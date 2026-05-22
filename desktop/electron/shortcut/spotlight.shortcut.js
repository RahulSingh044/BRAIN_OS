import { globalShortcut } from "electron";

const SHORTCUT_PRIMARY = "Ctrl+Shift+Space"

export function registerSpotlightShortcut(toggle) {
    // Unregister first to avoid conflicts on re-register
    if (globalShortcut.isRegistered(SHORTCUT_PRIMARY)) {
        globalShortcut.unregister(SHORTCUT_PRIMARY);
    }

    const ret = globalShortcut.register(SHORTCUT_PRIMARY, () => {
        toggle();
    });

    if (!ret) {
        console.error("[Spotlight] Shortcut registration FAILED — '" + SHORTCUT_PRIMARY + "' may be taken by the OS");
    } else {
        console.log("[Spotlight] Shortcut registered: " + SHORTCUT_PRIMARY);
    }
}

export function unregisterShortcuts() {
    globalShortcut.unregisterAll();
}