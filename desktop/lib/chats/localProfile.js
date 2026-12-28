import { randomUUID } from "node:crypto";

export function initializeLocalProfile(store) {
  // Keep the active profile's SQLite ownership without retaining account details.
  let id = store.get("localProfileId");
  if (!id) {
    id = store.get("user")?.id || randomUUID();
    store.set("localProfileId", id);
  }
  if (store.has("auth_token")) store.delete("auth_token");
  if (store.has("user")) store.delete("user");
  return id;
}
