export function createProviderStore(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS ai_provider_settings (
      key TEXT PRIMARY KEY NOT NULL,
      value_json TEXT NOT NULL CHECK (json_valid(value_json))
    )
  `);

  const read = db.prepare("SELECT value_json FROM ai_provider_settings WHERE key = ?");
  const write = db.prepare(`
    INSERT INTO ai_provider_settings (key, value_json) VALUES (?, ?)
    ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json
  `);

  const writeAll = db.transaction(settings => {
    for (const [key, value] of Object.entries(settings)) {
      write.run(key, JSON.stringify(value));
    }
  });

  return {
    get(key, fallback) {
      const row = read.get(key);
      return row ? JSON.parse(row.value_json) : fallback;
    },
    set(keyOrSettings, value) {
      if (typeof keyOrSettings === "string") {
        write.run(keyOrSettings, JSON.stringify(value));
      } else {
        writeAll(keyOrSettings);
      }
    },
  };
}
