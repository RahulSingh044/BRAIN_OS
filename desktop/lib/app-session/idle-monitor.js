import { powerMonitor } from "electron";

export function isUserIdle() {
    return powerMonitor.getSystemIdleTime() > 60;
}