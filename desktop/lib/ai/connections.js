import { createEmbeddings, createInference, InferenceError } from "./inference.js";
import { GEMINI_MODELS, geminiHeaders } from "./gemini.js";
import { supportsModel, tasks, taskOptions, validateAssignments } from "./tasks.js";
import { randomUUID } from "node:crypto";

const catalog = [
  {
    id: "groq", name: "Groq",
    keys: "https://console.groq.com/keys",
    chat: "https://api.groq.com/openai/v1/chat/completions",
    endpoint: "https://api.groq.com/openai/v1/models",
    valid: body => Array.isArray(body?.data),
  },
  {
    id: "openrouter", name: "OpenRouter",
    keys: "https://openrouter.ai/settings/keys",
    embeddings: "https://openrouter.ai/api/v1/embeddings",
    chat: "https://openrouter.ai/api/v1/chat/completions",
    endpoint: "https://openrouter.ai/api/v1/key",
    valid: body => body?.data && typeof body.data === "object" && !Array.isArray(body.data),
  },
  {
    id: "gemini", name: "Gemini",
    keys: "https://aistudio.google.com/apikey",
    endpoint: GEMINI_MODELS,
    chat: model => `${GEMINI_MODELS}/${model}:generateContent`,
    embeddings: model => `${GEMINI_MODELS}/${model}:batchEmbedContents`,
    headers: geminiHeaders,
    listModels: body => Array.isArray(body?.models) &&
      body.models.map(model => model?.name?.replace(/^models\//, "")),
    pageParameter: "pageToken",
    nextPage: body => body.nextPageToken,
  },
  {
    id: "openai", name: "OpenAI",
    keys: "https://platform.openai.com/api-keys",
    endpoint: "https://api.openai.com/v1/models",
    chat: "https://api.openai.com/v1/chat/completions",
    embeddings: "https://api.openai.com/v1/embeddings",
    listModels: body => Array.isArray(body?.data) && body.data.map(model => model?.id),
    pageParameter: "after",
    nextPage: body => body.has_more ? body.last_id : null,
  },
];

export class ConnectionError extends Error {}

function provider(id) {
  const item = catalog.find(p => p.id === id);
  if (!item) throw new ConnectionError("Choose a supported provider.");
  return item;
}

async function verify(item, key, request) {
  const endpoint = new URL(item.endpoint);
  const modelIds = new Set();
  const pageTokens = new Set();
  const signal = AbortSignal.timeout(12000);
  try {
    for (;;) {
      const response = await request(endpoint.href, {
        headers: item.headers?.(key) ?? { Authorization: `Bearer ${key}` },
        redirect: "error",
        signal,
      });
      if ([401, 403].includes(response.status))
        throw new ConnectionError("The provider rejected this key. Check the key and its permissions.");
      if (response.status === 429)
        throw new ConnectionError("Too many requests. Wait a moment and try again.");
      if (item.id === "gemini" && response.status === 400) {
        const body = await response.json().catch(() => null);
        if (body?.error?.details?.some(detail => detail.reason === "API_KEY_INVALID"))
          throw new ConnectionError("The provider rejected this key. Check the key and its permissions.");
      }
      if (!response.ok) break;
      const body = await response.json();
      if (item.valid?.(body)) return undefined;
      const models = item.listModels?.(body);
      if (!Array.isArray(models)) break;
      for (const id of models) {
        if (typeof id === "string" && id.length) modelIds.add(id);
      }
      const page = item.nextPage?.(body);
      if (!page) return [...modelIds];
      if (typeof page !== "string" || pageTokens.has(page)) break;
      pageTokens.add(page);
      endpoint.searchParams.set(item.pageParameter, page);
    }
  } catch (error) {
    if (error instanceof ConnectionError) throw error;
    throw new ConnectionError("Could not reach the provider. Check your connection and retry.");
  }
  throw new ConnectionError("The provider could not verify this key. Try again later.");
}

export function createConnections(store, storage, openExternal, request = fetch, onKeyIssuesChanged = () => {}) {
  const rows = () => store.get("connections", []);
  const keyIssues = new Map();
  const available = () => storage.isEncryptionAvailable() &&
    !(process.platform === "linux" && storage.getSelectedStorageBackend() === "basic_text");

  function state() {
    const saved = rows();
    const connections = saved.map(({ id, provider, name }) => ({ id, provider, name }));
    return {
      background: store.get("background", {}),
      active: store.get("active", false),
      modelsReviewed: store.get("modelsReviewed", false),
      tasks: taskOptions(saved),
      assignments: store.get("assignments", {}),
      completed: store.get("completed", false),
      secure: available(),
      keyIssues: [...keyIssues.values()],
      providers: catalog.map(({ id, name }) => ({ id, name })),
      connections,
    };
  }

  function find(id) {
    const row = rows().find(r => r.id === id);
    if (!row) throw new ConnectionError("Connection no longer exists. Reload and try again.");
    return row;
  }

  function requireStorage() {
    if (!available()) throw new ConnectionError("Unlock your system keyring to manage keys.");
  }

  function unlock(row) {
    requireStorage();
    try {
      return storage.decryptString(Buffer.from(row.encrypted, "base64"));
    } catch {
      throw new ConnectionError("Could not unlock this key. Replace it to reconnect.");
    }
  }

  function publishKeyIssue(id, issue) {
    if (issue) {
      if (keyIssues.get(id)?.kind === issue.kind) return;
      keyIssues.set(id, issue);
    } else if (!keyIssues.delete(id)) return;
    try {
      onKeyIssuesChanged([...keyIssues.values()], issue);
    } catch {
      console.warn("[BrainOS] Could not publish the provider key status.");
    }
  }

  // Resolve on every call so changes to keys and assignments take effect immediately.
  // Never substitute a recommendation for a missing or intentionally cleared assignment.
  function resolveTask(task, choice = store.get("assignments", {})[task.id]) {
    if (!choice) throw new InferenceError("unassigned", `Choose a model for ${task.name} in Task models.`);
    const row = rows().find(r => r.id === choice.connectionId);
    const eligible = row && task.priority.some(candidate =>
      candidate.model === choice.model && supportsModel(row, candidate));
    if (!eligible) throw new InferenceError("invalid_assignment", `Review the connection and model for ${task.name}.`);
    const item = provider(row.provider);
    const endpoint = task.id === "embedding" ? item.embeddings : item.chat;
    return {
      provider: row.provider, connectionId: row.id, model: choice.model,
      endpoint: typeof endpoint === "function" ? endpoint(choice.model) : endpoint, key: unlock(row),
      reportKeyIssue(kind) {
        if ((keyIssues.get(row.id)?.kind ?? null) === kind) return;
        const current = rows().find(connection => connection.id === row.id);
        if (current?.encrypted !== row.encrypted) return;
        publishKeyIssue(row.id, kind ? {
          connectionId: row.id, name: current.name, providerName: item.name, kind,
        } : undefined);
      },
    };
  }

  return {
    embed: createEmbeddings(resolveTask, request),
    infer: createInference(resolveTask, request),
    // Bind the exact credentials for both stages of one query. Never expose this through IPC.
    chatForQuery(override) {
      if (override === undefined && (!store.get("active", false) || !store.get("assignments", {}).chat)) return null;
      const config = resolveTask(tasks.find(t => t.id === "chat"), override);
      const run = createInference(() => config, request);
      return options => run("chat", options);
    },
    state,
    finish() {
      store.set({ completed: true, modelsReviewed: true });
      return state();
    },
    saveModels({ assignments: input, background = {} }) {
      const assignments = validateAssignments(taskOptions(rows()), input);
      if (!assignments) throw new ConnectionError("A connection or eligible model changed. Reload and review your choices.");
      const enabled = {};
      for (const { id, backgroundLabel } of tasks) {
        if (!backgroundLabel) continue;
        enabled[id] = Boolean(assignments[id]) && background[id] === true;
      }
      store.set({ assignments, background: enabled, active: true, completed: true, modelsReviewed: true });
      return state();
    },
    async openKeys(id) {
      await openExternal(provider(id).keys);
      return state();
    },
    async save(input) {
      requireStorage();
      const item = provider(input?.provider);
      const previous = input.id === undefined ? null : find(input.id);
      if (previous && previous.provider !== item.id)
        throw new ConnectionError("Add a new connection to change providers.");
      const name = typeof input.name === "string" ? input.name.trim() : "";
      const key = typeof input.key === "string" ? input.key.trim() : "";
      if (!name || name.length > 60 || /[\r\n]|gsk_|sk-(?:or-|proj-|svcacct-)?[a-z0-9_-]{16,}|AIza[a-z0-9_-]{25,}/i.test(name))
        throw new ConnectionError("Enter a short connection name without credentials.");
      if (!/^[!-~]{8,1024}$/.test(key) || name.includes(key))
        throw new ConnectionError("Enter a valid API key in the key field only.");
      const models = await verify(item, key, request);
      // Read again after network I/O so simultaneous saves cannot lose another connection.
      const all = rows();
      if (previous) find(previous.id);
      if (all.some(r => r.id !== previous?.id && r.name.toLowerCase() === name.toLowerCase()))
        throw new ConnectionError("That connection name is already in use.");
      const row = {
        id: previous?.id ?? randomUUID(), provider: item.id, name,
        encrypted: storage.encryptString(key).toString("base64"),
        ...(models !== undefined && { models }),
      };
      store.set("connections", previous ? all.map(r => r.id === row.id ? row : r) : [...all, row]);
      if (previous) publishKeyIssue(row.id);
      return state();
    },
    async test(id) {
      const row = find(id);
      const models = await verify(provider(row.provider), unlock(row), request);
      if (rows().some(current => current.id === id && current.encrypted === row.encrypted)) {
        // A test using an old key must not overwrite the replacement key's catalog.
        if (models !== undefined)
          store.set("connections", rows().map(current => current.id === id ? { ...current, models } : current));
        if (keyIssues.get(id)?.kind === "invalid_api_key") publishKeyIssue(id);
      }
      return state();
    },
    remove(id) {
      find(id);
      const assignments = store.get("assignments", {});
      for (const [task, choice] of Object.entries(assignments)) {
        if (choice?.connectionId === id) assignments[task] = null;
      }
      const background = store.get("background", {});
      for (const key of Object.keys(background)) if (!assignments[key]) background[key] = false;
      store.set({ connections: rows().filter(r => r.id !== id), assignments, background });
      publishKeyIssue(id);
      return state();
    },
  };
}
