// Eligibility and priority live here. Earlier pairs win, then connection creation order.
// Keep provider IDs alongside model IDs even when both services offer the same model.
const fast = { provider: "groq", model: "openai/gpt-oss-20b" };
const large = { provider: "groq", model: "openai/gpt-oss-120b" };
const qwen = { provider: "groq", model: "qwen/qwen3.8-27b" };
const mini = { provider: "openrouter", model: "openai/gpt-4o-mini" };
const precise = { provider: "openrouter", model: "openai/gpt-4.1-mini" };
const summary = { provider: "openrouter", model: "qwen/qwen3-32b" };

function task(id, group, name, description, priority) {
  return { id, group, name, description, priority };
}

export const tasks = [
  task("query_planning", "Chat & search", "Query planning",
    "Choose what to search and interpret time ranges.", [fast, large, precise, mini]),
  task("answer_generation", "Chat & search", "Answer generation",
    "Write answers using retrieved files and activity.", [large, precise, fast, qwen, mini, summary]),
  task("chat_title", "Chat & search", "Chat titles",
    "Name a conversation from its first message.", [fast, mini, qwen, large, precise, summary]),
  task("working_memory", "Memory", "Working memory",
    "Track the current task and open questions in a conversation.", [large, fast, qwen, precise, mini]),
  task("memory_classification", "Memory", "Memory classification",
    "Identify facts and events to remember.", [fast, qwen, large, mini, precise]),
  task("file_summary", "Files & images", "File summaries",
    "Summarize documents during indexing.", [summary, mini, fast, large, precise, qwen]),
  task("image_understanding", "Files & images", "Image understanding",
    "Describe images directly using a vision model.", [mini, precise]),
  task("image_text_summary", "Files & images", "Image text interpretation",
    "Summarize text already extracted by OCR.", [mini, precise, fast, large, summary, qwen]),
  task("embedding", "Semantic search", "Shared embeddings",
    "Use one vector space for files, memories and queries. Switching models requires re-indexing when activated.", [
      { provider: "openrouter", model: "sentence-transformers/all-minilm-l6-v2" },
      { provider: "openrouter", model: "openai/text-embedding-3-small" },
    ]),
  task("timeline_chunk", "Timeline", "Activity summaries",
    "Summarize short intervals of desktop activity.", [fast, large, mini, precise]),
  task("timeline_session", "Timeline", "Session summaries",
    "Combine activity summaries into a session overview.", [large, fast, precise, mini]),
];

export function taskOptions(connections) {
  return tasks.map(({ priority, ...info }) => ({
    ...info,
    providers: [...new Set(priority.map(p => p.provider))],
    choices: priority.flatMap(({ provider, model }) =>
      connections.filter(c => c.provider === provider).map(c => ({ connectionId: c.id, model }))),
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
