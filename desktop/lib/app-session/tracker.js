import { closeTrackedApps, trackProcess } from "./process-tracker.js";
import { trackFocus } from "./session-manager.js";

export function startAppTracker({ onEvent }) {
    console.log("[App-Session] Starting app tracker");

    const controller = new AbortController();
    const options = { onEvent, signal: controller.signal };
    const processTimer = startPolling(trackProcess, options, 5000);
    const focusTimer = startPolling(trackFocus, options, 1000);

    return {
        stop() {
            controller.abort();
            clearInterval(processTimer);
            clearInterval(focusTimer);
            closeTrackedApps(Date.now());
        }
    };
}

function startPolling(track, options, intervalMs) {
    let running = false;
    async function poll() {
        if (running || options.signal.aborted) return;
        running = true;
        try {
            await track(options);
        } catch (error) {
            console.error(`[App-Session] ${track.name} failed:`, error);
        } finally {
            running = false;
        }
    }

    void poll();
    return setInterval(poll, intervalMs);
}
