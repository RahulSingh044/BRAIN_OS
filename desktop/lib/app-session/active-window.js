import { activeWindow } from "get-windows";


export async function getActiveWindow() {
    const win = await activeWindow();

    if (!win) return null;

    return {
        appName: win.owner.name,
        title: win.title,
        path: win.owner.path,
        pid: win.owner.processId,
    };
}