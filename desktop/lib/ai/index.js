// Electron main process only. Settings and prompt calls share one credential store.
import { safeStorage, shell } from "electron";
import Store from "electron-store";
import { createConnections } from "./connections.js";

export { InferenceError } from "./inference.js";
export { ConnectionError } from "./connections.js";

let service;
export function getProviderService() {
  service ??= createConnections(new Store({ name: "ai-providers" }), safeStorage,
    url => shell.openExternal(url));
  return service;
}

// Example: await infer("chat_title", { system: "Write a short title.", prompt: message });
/** @type {ReturnType<typeof createConnections>["infer"]} */
export const infer = (taskId, options) => getProviderService().infer(taskId, options);
