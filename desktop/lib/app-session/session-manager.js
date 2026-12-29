import { getActiveWindow } from "./active-window.js";
import { activeApps } from "./memory.store.js";

let currentFocusedPid = null;
let focusedStartedAt = null;

export async function trackFocus({ signal, onEvent = () => { } } = {}) {
    const win = await getActiveWindow();

    if (signal?.aborted || !win) return;

    const app = activeApps.get(win.pid);


    if (!app) return;

    if (currentFocusedPid !== win.pid) {
        if (currentFocusedPid) {
            const previous =
                activeApps.get(currentFocusedPid);

            if (previous && focusedStartedAt) {
                previous.state = "BACKGROUND";
                previous.focusTime +=
                    Date.now() - focusedStartedAt;
            }
        }

        currentFocusedPid = win.pid;
        focusedStartedAt = Date.now();

        app.state = "FOCUSED";
        app.title = win.title;
        app.path = app.path || win.path;

        onEvent({
            entryType: "app",
            type: "APP_FOCUSED",
            data: app,
        });

        return app;
    }
}