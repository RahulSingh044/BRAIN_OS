import { activeApps } from "./memory.store.js";
import { db } from "./db-client.js";
import { randomUUID } from "crypto";
import { getActiveWindow } from "./active-window.js";
import { openWindows } from "get-windows";
export async function trackProcess({ onEvent = () => { } } = {}) {
    const [windows, focused] = await Promise.all([
        openWindows(),   // all open GUI windows
        getActiveWindow(),  // currently focused one
    ]);

    if (!windows?.length) {
        console.log("[App-Session] No open windows detected");
        return;
    }

    const focusedPid = focused?.owner?.processId ?? null;

    // Deduplicate by owner PID — one session per app, not per window
    const uniqueApps = new Map(); // pid → window
    for (const win of windows) {
        const pid = win.owner?.processId;
        if (!pid) continue;
        // Keep the focused window's entry if there are multiple windows for same app
        if (!uniqueApps.has(pid) || pid === focusedPid) {
            uniqueApps.set(pid, win);
        }
    }

    const currentPids = new Set(uniqueApps.keys());

    // Register new apps
    for (const [pid, win] of uniqueApps.entries()) {
        if (!activeApps.has(pid)) {
            const app = {
                id: randomUUID(),
                pid,
                appName: win.owner.name,
                path: win.owner.path || "",
                title: win.title || "",
                startedAt: Date.now(),
                focusTime: 0,
                state: pid === focusedPid ? "FOCUSED" : "BACKGROUND",
            };

            onEvent({ entryType: "app", type: "APP_STARTED", data: app });
            activeApps.set(pid, app);
        } else {
            const app = activeApps.get(pid);
            app.title = win.title || app.title;
            app.state = pid === focusedPid ? "FOCUSED" : "BACKGROUND";
        }
    }

    // Detect closed apps
    for (const [pid, app] of activeApps.entries()) {
        if (!currentPids.has(pid)) {
            app.endedAt = Date.now();
            app.state = "CLOSED";
            app.durationSeconds = Math.round((app.endedAt - app.startedAt) / 1000);

            // console.log(`[App-Session] Closed: ${app.appName}, duration: ${app.durationSeconds}s`);
            onEvent({ entryType: "app", type: "APP_CLOSED", data: app });
            saveClosedApp(app);
            activeApps.delete(pid);
        }
    }
}

const saveClosedApp = (app) => {
    try {
        const stmt = db.prepare(`
            INSERT OR IGNORE INTO app_sessions (
              id,
              app_name,
              window_title,
              executable_path,
              started_at,
              ended_at,
              duration_seconds,
              was_idle
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        `);

        stmt.run(
            app.id,
            app.appName,
            app.title || "",
            app.path || "",
            app.startedAt,
            app.endedAt,
            app.durationSeconds,
            app.wasIdle ? 1 : 0
        );
    } catch (err) {
        console.error("[App-Session] Failed to save app session:", err);
    }
};