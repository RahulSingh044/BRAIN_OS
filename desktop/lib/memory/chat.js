import { backgroundEnabled, embedOptional, infer } from "../ai/index.js";
import { classificationPrompt, workingMemoryPrompt } from "../ai/prompts/memory.js";
import { getRecentTranscript, persistMemory } from "../chats/dbclient.js";

function transcriptText({ role, content }) {
  if (role === "assistant") {
    try {
      const payload = JSON.parse(content);
      const answer = payload.answer ?? payload;
      content = answer.paragraphs?.map(p => p.text).join("\n") ?? "";
    } catch {
      // Plain text replies need no conversion.
    }
  }
  return { role, content: content.slice(0, 4000) };
}

async function updateWorkingMemory(userId, chatId, messages) {
  const { json } = await infer("working_memory", workingMemoryPrompt(messages));
  const { active_task, entities_in_focus, open_questions } = json;
  const strings = value => Array.isArray(value) && value.every(s => typeof s === "string");
  if (typeof active_task !== "string" || !strings(entities_in_focus) || !strings(open_questions)) return;
  persistMemory(userId, chatId, { working_memory: { active_task, entities_in_focus, open_questions } });
}

async function classify(userId, chatId, message) {
  const segments = new Intl.Segmenter(undefined, { granularity: "sentence" }).segment(message);
  const sentences = [...new Set(Array.from(segments, s => s.segment.trim()))]
    .filter(s => s.length >= 4 && s.length <= 1000).slice(0, 16);
  if (!sentences.length) return;
  const { json } = await infer("memory_classification", classificationPrompt(sentences));
  if (!Array.isArray(json.items)) return;

  // Store only original user text. The model may select a sentence, never author a fact.
  const accepted = new Map();
  for (const item of json.items) {
    const { index, type, importance } = item ?? {};
    if (!Number.isInteger(index) || !sentences[index] || accepted.has(index)) continue;
    if (!["GLOBAL_SEMANTIC", "GLOBAL_EPISODIC", "CHAT_SEMANTIC"].includes(type)) continue;
    const minimum = type === "GLOBAL_SEMANTIC" ? 0.85 : type === "GLOBAL_EPISODIC" ? 0.7 : 0;
    if (!Number.isFinite(importance) || importance < minimum || importance > 1) continue;
    accepted.set(index, { content: sentences[index], type, importance });
  }
  const facts = [...accepted.values()];
  if (!facts.length) return;
  const vectors = await embedOptional(facts.map(f => f.content));
  const semantic_memories = [], episodic_memories = [];
  facts.forEach(({ content, type, importance }, i) => {
    const embedding = vectors[i] ?? null;
    if (type === "GLOBAL_EPISODIC") episodic_memories.push({ event: content, importance, embedding });
    else semantic_memories.push({ scope: type === "CHAT_SEMANTIC" ? chatId : "global", content, importance, embedding });
  });
  persistMemory(userId, chatId, { semantic_memories, episodic_memories });
}

// Serialize working-memory writes per conversation. Classification runs independently.
const pending = new Map();
export async function syncMemory(userId, chatId, message, answerText) {
  const jobs = [];
  if (backgroundEnabled("memory_classification")) jobs.push(classify(userId, chatId, message));
  if (backgroundEnabled("working_memory")) {
    const messages = getRecentTranscript(chatId, 5).map(transcriptText);
    messages.push({ role: "assistant", content: answerText.slice(0, 4000) });
    const previous = pending.get(chatId) ?? Promise.resolve();
    const job = previous.then(() => {
      if (backgroundEnabled("working_memory")) return updateWorkingMemory(userId, chatId, messages);
    }).catch(reportFailure).finally(() => {
      if (pending.get(chatId) === job) pending.delete(chatId);
    });
    pending.set(chatId, job);
    jobs.push(job);
  }
  await Promise.all(jobs);
}

export function reportFailure(error) {
  console.warn("[memory] Update failed:", error.code ?? "unavailable");
}
