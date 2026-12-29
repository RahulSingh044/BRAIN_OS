import { activeApps } from "./memory.store.js";
import { db } from "./db-client.js";
import { withActivityTransaction } from "../activityDb.js";
import { randomUUID } from "crypto";
import { getActiveWindow } from "./active-window.js";
import { openWindows } from "get-windows";
export async function trackProcess({ signal, onEvent = () => { } } = {}) {
    const [windows, focused] = await Promise.all([
        openWindows(),   // all open GUI windows
        getActiveWindow(),  // currently focused one
    ]);

    if (signal?.aborted || !Array.isArray(windows)) return;

    const observedAt = Date.now();
    const focusedPid = focused?.pid ?? null;

    const uniqueApps = new Map(); // pid → window
    for (const win of windows) {
        const pid = win.owner?.processId;
        if (!pid) continue;
        // Keep the focused window's entry if there are multiple windows for same app
        if (!uniqueApps.has(pid) || pid === focusedPid) {
            uniqueApps.set(pid, win);
        }
    }

    // Register new apps
    for (const [pid, win] of uniqueApps.entries()) {
        if (!activeApps.has(pid)) {
            const app = {
                id: randomUUID(),
                pid,
                appName: win.owner.name,
                path: win.owner.path || "",
                title: win.title || "",
                startedAt: observedAt,
                focusTime: 0,
                state: pid === focusedPid ? "FOCUSED" : "BACKGROUND",
            };

            activeApps.set(pid, app);
            try {
                withActivityTransaction(() => {
                    insertApp.run(app.id, app.appName, app.title, app.path, app.startedAt);
                    onEvent({ entryType: "app", type: "APP_STARTED", data: app, timestamp_ms: observedAt });
                });
            } catch (error) {
                activeApps.delete(pid);
                throw error;
            }
        } else {
            const app = activeApps.get(pid);
            app.title = win.title || app.title;
            app.state = pid === focusedPid ? "FOCUSED" : "BACKGROUND";
        }
    }

    for (const [pid, app] of activeApps) {
        if (uniqueApps.has(pid)) continue;
        activeApps.delete(pid);
        try {
            withActivityTransaction(() => {
                const closedApp = saveClosedApp(app, observedAt);
                onEvent({ entryType: "app", type: "APP_CLOSED", data: closedApp, timestamp_ms: observedAt });
            });
        } catch (error) {
            activeApps.set(pid, app);
            throw error;
        }
    }
    onEvent({ entryType: "app", type: "APPS_OBSERVED", timestamp_ms: observedAt });
}

const insertApp = db.prepare(`
    INSERT INTO app_sessions (id, app_name, window_title, executable_path, started_at)
    VALUES (?, ?, ?, ?, ?)
`);

const updateApp = db.prepare(`
    UPDATE app_sessions
    SET window_title = ?, executable_path = ?, ended_at = ?, duration_seconds = ?, was_idle = ?
    WHERE id = ?
`);

function saveClosedApp(app, observedAt) {
    const endedAt = Math.max(observedAt, app.startedAt);
    const durationSeconds = Math.round((endedAt - app.startedAt) / 1000);
    const { changes } = updateApp.run(
        app.title || "", app.path || "", endedAt, durationSeconds, app.wasIdle ? 1 : 0, app.id
    );
    if (changes !== 1) throw new Error("App session row is missing.");
    return { ...app, endedAt, durationSeconds, state: "CLOSED" };
}

const finalizeActiveApps = db.transaction(endedAt => {
    for (const app of activeApps.values()) saveClosedApp(app, endedAt);
});

export function closeTrackedApps(endedAt) {
    finalizeActiveApps(endedAt);
    activeApps.clear();
}
