// Electron main process only. Settings and prompt calls share one credential store.
import { safeStorage, shell } from "electron";
import { activityDb } from "../activityDb.js";
import { createConnections } from "./connections.js";
import { createProviderStore } from "./providerStore.js";
import { publishKeyIssues } from "../../electron/main/notifications.js";

export { InferenceError } from "./inference.js";
export { ConnectionError } from "./connections.js";

let service;
export function getProviderService() {
  service ??= createConnections(createProviderStore(activityDb), safeStorage,
    url => shell.openExternal(url), fetch, publishKeyIssues);
  return service;
}

export function backgroundEnabled(taskId) {
  const state = getProviderService().state();
  return state.active && state.background[taskId] === true && Boolean(state.assignments[taskId]);
}
/** @type {ReturnType<typeof createConnections>["infer"]} */
export const infer = (taskId, options) => getProviderService().infer(taskId, options);

// Indexing and keyword search remain usable without vector search.
export async function embedOptional(texts, timeoutMs) {
  if (!texts.length || !backgroundEnabled("embedding")) return [];
  try {
    return await getProviderService().embed(texts, timeoutMs);
  } catch (error) {
    console.warn("[embeddings] Skipping vector search or indexing:", error.code ?? "unavailable");
    return [];
  }
}
