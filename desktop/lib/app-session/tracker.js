import { closeTrackedApps, trackProcess } from "./process-tracker.js";
import { trackFocus } from "./session-manager.js";

export function startAppTracker({ onEvent }) {
    console.log("[App-Session] Starting app tracker");

    const controller = new AbortController();
    const options = { onEvent, signal: controller.signal };
    let processTimer;
    let focusTimer;
    const stopPolling = () => {
        controller.abort();
        clearInterval(processTimer);
        clearInterval(focusTimer);
    };
    const handlePermissionDenied = (error) => {
        const output = `${error?.message ?? ""}\n${error?.stdout ?? ""}\n${error?.stderr ?? ""}`;
        if (process.platform !== "darwin" || !/screen recording permission/i.test(output)) return false;
        if (controller.signal.aborted) return true;
        stopPolling();
        console.warn("[App-Session] App and window tracking paused: Screen Recording access is required.");
        try {
            closeTrackedApps(Date.now());
        } catch (closeError) {
            console.error("[App-Session] Could not close tracked apps:", closeError);
        }
        return true;
    };

    processTimer = startPolling(trackProcess, options, 5000, handlePermissionDenied);
    focusTimer = startPolling(trackFocus, options, 1000, handlePermissionDenied);

    return {
        stop() {
            stopPolling();
            closeTrackedApps(Date.now());
        }
    };
}

function startPolling(track, options, intervalMs, onPermissionDenied) {
    let running = false;
    async function poll() {
        if (running || options.signal.aborted) return;
        running = true;
        try {
            await track(options);
        } catch (error) {
            if (onPermissionDenied(error)) return;
            console.error(`[App-Session] ${track.name} failed:`, error);
        } finally {
            running = false;
        }
    }

    void poll();
    return setInterval(poll, intervalMs);
}
