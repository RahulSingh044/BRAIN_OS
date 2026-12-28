import { createEmbeddings, createInference, InferenceError } from "./inference.js";
import { tasks, taskOptions, validateAssignments } from "./tasks.js";
import { randomUUID } from "node:crypto";

const catalog = [
  {
    id: "groq", name: "Groq",
    keys: "https://console.groq.com/keys",
    chat: "https://api.groq.com/openai/v1/chat/completions",
    endpoint: "https://api.groq.com/openai/v1/models",
    valid: data => Array.isArray(data),
  },
  {
    id: "openrouter", name: "OpenRouter",
    keys: "https://openrouter.ai/settings/keys",
    embeddings: "https://openrouter.ai/api/v1/embeddings",
    chat: "https://openrouter.ai/api/v1/chat/completions",
    endpoint: "https://openrouter.ai/api/v1/key",
    valid: data => data && typeof data === "object" && !Array.isArray(data),
  },
];

export class ConnectionError extends Error {}

function provider(id) {
  const item = catalog.find(p => p.id === id);
  if (!item) throw new ConnectionError("Choose a supported provider.");
  return item;
}

async function verify(item, key, request) {
  let response;
  try {
    response = await request(item.endpoint, {
      headers: { Authorization: `Bearer ${key}` },
      redirect: "error",
      signal: AbortSignal.timeout(12000),
    });
    if (response.ok && item.valid((await response.json()).data)) return;
  } catch {
    throw new ConnectionError("Could not reach the provider. Check your connection and retry.");
  }
  if ([401, 403].includes(response.status))
    throw new ConnectionError("The provider rejected this key. Check the key and its permissions.");
  if (response.status === 429)
    throw new ConnectionError("Too many requests. Wait a moment and try again.");
  throw new ConnectionError("The provider could not verify this key. Try again later.");
}

export function createConnections(store, storage, openExternal, request = fetch) {
  const rows = () => store.get("connections", []);
  const available = () => storage.isEncryptionAvailable() &&
    !(process.platform === "linux" && storage.getSelectedStorageBackend() === "basic_text");

  function state() {
    const connections = rows().map(({ id, provider, name }) => ({ id, provider, name }));
    return {
      background: store.get("background", {}),
      active: store.get("active", false),
      modelsReviewed: store.get("modelsReviewed", false),
      tasks: taskOptions(connections),
      assignments: store.get("assignments", {}),
      completed: store.get("completed", false),
      secure: available(),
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

  // Resolve on every call so changes to keys and assignments take effect immediately.
  // Never substitute a recommendation for a missing or intentionally cleared assignment.
  function resolveTask(task, choice = store.get("assignments", {})[task.id]) {
    if (!choice) throw new InferenceError("unassigned", `Choose a model for ${task.name} in Task models.`);
    const row = rows().find(r => r.id === choice.connectionId);
    const eligible = row && task.priority.some(p => p.provider === row.provider && p.model === choice.model);
    if (!eligible) throw new InferenceError("invalid_assignment", `Review the connection and model for ${task.name}.`);
    return {
      provider: row.provider, connectionId: row.id, model: choice.model,
      endpoint: task.id === "embedding" ? provider(row.provider).embeddings : provider(row.provider).chat, key: unlock(row),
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
      if (!name || name.length > 60 || /[\r\n]|gsk_|sk-or-/i.test(name))
        throw new ConnectionError("Enter a short connection name without credentials.");
      if (!/^[!-~]{8,1024}$/.test(key) || name.includes(key))
        throw new ConnectionError("Enter a valid API key in the key field only.");
      await verify(item, key, request);
      // Read again after network I/O so simultaneous saves cannot lose another connection.
      const all = rows();
      if (previous) find(previous.id);
      if (all.some(r => r.id !== previous?.id && r.name.toLowerCase() === name.toLowerCase()))
        throw new ConnectionError("That connection name is already in use.");
      const row = {
        id: previous?.id ?? randomUUID(), provider: item.id, name,
        encrypted: storage.encryptString(key).toString("base64"),
      };
      store.set("connections", previous ? all.map(r => r.id === row.id ? row : r) : [...all, row]);
      return state();
    },
    async test(id) {
      const row = find(id);
      await verify(provider(row.provider), unlock(row), request);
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
      return state();
    },
  };
}
