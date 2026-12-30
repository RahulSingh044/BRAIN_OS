import { getLoadablePath } from "sqlite-vec";
import path from "node:path";

export function loadSQLiteVec(db) {
    try {
        let extensionPath = getLoadablePath();
        if (process.resourcesPath) {
            const archive = path.join(process.resourcesPath, "app.asar") + path.sep;
            if (extensionPath.startsWith(archive)) {
                // SQLite loads native libraries from the filesystem, outside ASAR.
                extensionPath = path.join(
                    process.resourcesPath, "app.asar.unpacked", extensionPath.slice(archive.length)
                );
            }
        }
        db.loadExtension(extensionPath);
        return true;
    } catch (err) {
        console.error("[sqlite-vec] Failed:", err);
        return false;
    }
}
