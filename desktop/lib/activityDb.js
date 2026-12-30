import { openEncryptedDatabase } from "./sqlite/encryptedDatabase.js";
import { DATABASE } from "./paths.js";

export const activityDb = openEncryptedDatabase(DATABASE);
activityDb.pragma("foreign_keys = ON");

export const withActivityTransaction = callback => activityDb.transaction(callback)();
