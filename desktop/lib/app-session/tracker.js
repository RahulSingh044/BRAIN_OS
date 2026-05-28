import { trackProcess } from "./process-tracker.js";
import { trackFocus } from "./session-manager.js";

export function startAppTracker({ onEvent }) {
    console.log("[App-Session] Starting app tracker");

    // Run immediately on startup, don't wait for first interval
    runProcess(onEvent);
    runFocus(onEvent);

    setInterval(() => runProcess(onEvent), 5000);
    setInterval(() => runFocus(onEvent), 1000);
}

async function runProcess(onEvent) {
    try {
        // console.log("[App-Session] trackProcess tick");
        await trackProcess({ onEvent });
    } catch (err) {
        console.error("[App-Session] trackProcess error:", err);
    }
}

async function runFocus(onEvent) {
    try {
        await trackFocus({ onEvent });
    } catch (err) {
        console.error("[App-Session] trackFocus error:", err);
    }
}