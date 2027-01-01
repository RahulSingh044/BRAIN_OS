import { BrowserWindow, screen, app } from "electron";
import path from "path";
import { fileURLToPath } from "url";
import { runtimePort } from "../runtime.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

let mainWindow;
let isQuitting = false;
const preloadPath = path.join(__dirname, "../preload/preload.cjs");

export function getAppURL() {
    const isDev = !app.isPackaged;

    if (isDev) {
        return "http://localhost:3000";
    }

    return `http://127.0.0.1:${runtimePort}`;
}

export const createWindow = (page) => {
    const url = page ? new URL(page, getAppURL()).href : getAppURL();
    if (mainWindow && !mainWindow.isDestroyed()) {
        if (page && mainWindow.webContents.getURL() !== url) {
            mainWindow.loadURL(url).catch(() => console.warn("[BrainOS] Could not open the requested page."));
        }
        if (mainWindow.isMinimized()) mainWindow.restore();
        mainWindow.show();
        mainWindow.focus();
        return mainWindow;
    }

    console.log("PRELOAD PATH:", preloadPath);

    mainWindow = new BrowserWindow({
        width: 1200,
        height: 800,
        webPreferences: {
            preload: preloadPath,
            contextIsolation: true,
            nodeIntegration: false,
        },
    });

    mainWindow.loadURL(url);

    mainWindow.on("close", (event) => {
        if (isQuitting) return;

        event.preventDefault();
        mainWindow.hide();
    });

    mainWindow.on("closed", () => {
        mainWindow = null;
    });

    // mainWindow.webContents.openDevTools();
    return mainWindow;
};

export function showMainWindow(page) {
    return createWindow(page);
}

export function getMainWindow() {
    return mainWindow && !mainWindow.isDestroyed() ? mainWindow : null;
}

export function allowAppQuit() {
    isQuitting = true;
}

let spotlightWindow;

export function createSpotlightWindow() {
    if (spotlightWindow && !spotlightWindow.isDestroyed()) {
        return spotlightWindow;
    }

    spotlightWindow = new BrowserWindow({
        width: 700,
        height: 450,

        frame: false,
        transparent: true,
        backgroundColor: "#00000000",

        resizable: false,
        movable: false,

        alwaysOnTop: true,
        skipTaskbar: true,

        focusable: true,
        show: false,

        // type: "toolbar",

        hasShadow: false,

        webPreferences: {
            contextIsolation: true,
            sandbox: false,
            nodeIntegration: false,
            preload: preloadPath,
            spellcheck: false,
        },
    });

    // IMPORTANT FOR LINUX
    spotlightWindow.setAlwaysOnTop(true, "screen-saver");

    spotlightWindow.setVisibleOnAllWorkspaces(true);

    spotlightWindow.loadURL(`${getAppURL()}/spotlight`);

    spotlightWindow.on("blur", () => {
        if (!spotlightWindow?.isDestroyed()) {
            spotlightWindow.hide();
        }
    });

    spotlightWindow.on("close", (event) => {
        if (isQuitting) return;

        event.preventDefault();
        spotlightWindow.hide();
    });

    spotlightWindow.on("closed", () => {
        spotlightWindow = null;
    });

    return spotlightWindow;
}

export function isSearchSender(event) {
    const frame = event.senderFrame;
    if (!frame || frame !== event.sender.mainFrame || new URL(frame.url).origin !== getAppURL()) return false;
    return event.sender === getMainWindow()?.webContents ||
        (spotlightWindow && !spotlightWindow.isDestroyed() && event.sender === spotlightWindow.webContents);
}

export function toggleSpotlightWindow() {
    const win = createSpotlightWindow();

    if (!win || win.isDestroyed()) return;

    if (win.isVisible()) {
        win.hide();
        return;
    }

    const { width, height } = screen
        .getPrimaryDisplay()
        .workAreaSize;

    win.setPosition(
        Math.round((width - 700) / 2),
        Math.round(height * 0.18)
    );

    // VERY IMPORTANT ON LINUX
    app.focus({ steal: true });

    win.show();

    win.setAlwaysOnTop(true, "screen-saver");

    win.moveTop();

    win.focus();

    win.webContents.focus();

    // Tell the renderer this is a fresh visit → start a new chat.
    win.webContents.send("spotlight:reset");
}
