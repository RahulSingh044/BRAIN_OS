// Eligibility and priority live here. Earlier pairs win, then connection creation order.
// Keep provider IDs alongside model IDs even when both services offer the same model.
const fast = { provider: "groq", model: "openai/gpt-oss-20b" };
const large = { provider: "groq", model: "openai/gpt-oss-120b" };
const qwen = { provider: "groq", model: "qwen/qwen3.8-27b" };
const mini = { provider: "openrouter", model: "openai/gpt-4o-mini" };
const precise = { provider: "openrouter", model: "openai/gpt-4.1-mini" };
const summary = { provider: "openrouter", model: "qwen/qwen3-32b" };
const openaiMini = { provider: "openai", model: "gpt-5.4-mini" };
const openaiNano = { provider: "openai", model: "gpt-5.4-nano" };
const geminiLite = { provider: "gemini", model: "gemini-3.5-flash-lite" };
const geminiFlash = { provider: "gemini", model: "gemini-3.8-flash" };

const backgroundLabels = {
  working_memory: "Send recent chat messages to update working memory",
  memory_classification: "Send new messages to identify facts and events",
  file_summary: "Send file excerpts for automatic summaries",
  image_understanding: "Send images for automatic analysis",
  embedding: "Send search terms, file excerpts, summaries and remembered facts for embeddings",
  timeline: "Send activity for automatic summaries",
};

function task(id, group, name, description, priority) {
  return { id, group, name, description, priority, backgroundLabel: backgroundLabels[id] };
}

export const tasks = [
  task("chat", "Chat & search", "Chat",
    "Plan each search and answer your question using the same model.", [large, precise, fast, mini, openaiMini, geminiFlash, openaiNano, geminiLite]),
  task("working_memory", "Memory", "Working memory",
    "Track what you're working on, key details and open questions in this chat so follow-ups make sense.", [large, fast, qwen, precise, mini, openaiNano, geminiLite, openaiMini, geminiFlash]),
  task("memory_classification", "Memory", "Memory classification",
    "Decide which facts or past events to remember across chats, which details belong only to this chat and what to ignore.", [fast, qwen, large, mini, precise, openaiNano, geminiLite, openaiMini, geminiFlash]),
  task("file_summary", "Files & images", "File summaries",
    "Summarize documents during indexing.", [summary, mini, fast, large, precise, qwen, openaiNano, geminiLite, openaiMini, geminiFlash]),
  task("image_understanding", "Files & images", "Image understanding",
    "Describe images and read visible text directly with a vision model.", [mini, qwen, precise, openaiMini, geminiFlash, openaiNano, geminiLite]),
  // Dedicated OCR is on hold. Restore image_text_summary when extracted text is available.
  // task("image_text_summary", "Files & images", "Image text interpretation",
  //   "Summarize text extracted by OCR.", [mini, precise, fast, large, summary, qwen]),
  // SQLite uses float32 byte length to distinguish vector spaces. Keep these
  // widths distinct until stored vectors carry their embedding model identity.
  task("embedding", "Semantic search", "Shared embeddings",
    "Use one vector space for files, memories and queries. Changing models excludes old vectors until content is indexed again.", [
      { provider: "openrouter", model: "sentence-transformers/all-minilm-l6-v2", dimensions: 384 },
      { provider: "openrouter", model: "openai/text-embedding-3-small", dimensions: 1536 },
      { provider: "openai", model: "text-embedding-3-small", dimensions: 1024, requestDimensions: true },
      { provider: "gemini", model: "gemini-embedding-2", dimensions: 768 },
    ]),
  task("timeline", "Timeline", "Activity & session summaries",
    "Summarize short activity intervals and combine them into a work session overview.", [fast, large, precise, mini, openaiNano, geminiLite, openaiMini, geminiFlash]),
];

export function supportsModel(connection, candidate) {
  return connection.provider === candidate.provider &&
    (connection.models === undefined || connection.models.includes(candidate.model));
}

export function taskOptions(connections) {
  return tasks.map(({ priority, ...info }) => ({
    ...info,
    providers: [...new Set(priority.map(p => p.provider))],
    choices: priority.flatMap(candidate => connections.filter(c => supportsModel(c, candidate))
      .map(c => ({ connectionId: c.id, model: candidate.model }))),
  }));
}

// Only persist known fields. Null is an explicit decision to leave a task unassigned.
export function validateAssignments(options, input) {
  if (!input || typeof input !== "object" || Array.isArray(input) ||
      Object.keys(input).length !== options.length) return null;
  const result = {};
  for (const { id, choices } of options) {
    if (!Object.hasOwn(input, id)) return null;
    const value = input[id];
    if (value === null) {
      // When a required provider is missing, suggest a default once it is added.
      if (choices.length) result[id] = null;
      continue;
    }
    const match = choices.find(c => c.connectionId === value?.connectionId && c.model === value?.model);
    if (!match) return null;
    result[id] = match;
  }
  return result;
}
