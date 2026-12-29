process.env.NODE_OPTIONS = "--max-old-space-size=128";

if (global.gc) {
  setInterval(() => global.gc(), 30_000);
}

import { startCommandWatcher } from "../../lib/terminal/commandWatcher.js";
import { replayMissedEvents } from "../../lib/terminal/commandWatcher.js";
import { getLastProcessedTimestamp } from "../../lib/terminal/commandWatcher.js";
import { startLogRotationService, stopLogRotationService } from "../../lib/terminal/logRotation.js";
import { getLastSeenTimestamp, saveLastSeenTimestamp } from "../../lib/terminal/lastSeen.js";
import { startGlobalWatcher, stopGlobalWatcher } from "../../lib/file_event/watcher.js";
import {
  replayMissedFileWatcherEvents,
  startFileWatcherLogWatcher,
  stopFileWatcherLogWatcher,
} from "../../services/file_system/scanner.js";
import fs from "fs";
import path from "path";
import { PID_FILE, READY_FILE } from "../../lib/paths.js";
import { SessionDetector } from "../../lib/memory/sessionDetechtor.js";
import { startBrowserServer } from "../../lib/browser/server.js";
import { listPendingSessionFiles, recoverMemorySessions } from "../../lib/memory/sessionRecovery.js";
import { startAppTracker } from "../../lib/app-session/tracker.js";

// ── track everything we start so shutdown can stop it cleanly ──
const state = {
  commandWatcher: null,
  browserServer: null,
  fileScannerLogWatcher: null,
  isShuttingDown: false,
  sessionDetector: null,
  keepAliveInterval: null,
  started: false,
  recoveryController: null,
  recoveryRetry: null,
};

// ── write PID so main app and OS startup can find this process ──
function writePid() {
  fs.mkdirSync(path.dirname(PID_FILE), { recursive: true });
  fs.writeFileSync(PID_FILE, String(process.pid));
}

function clearPid() {
  try { fs.unlinkSync(PID_FILE); } catch { }
  try { fs.unlinkSync(READY_FILE); } catch { }
}

function markReady() {
  fs.writeFileSync(READY_FILE, JSON.stringify({
    pid: process.pid,
    startedAt: Date.now(),
    monitors: {
      terminal: true,
      file: true,
      browser: true,
    },
  }));
}

// ── graceful shutdown — called on any termination signal ──
async function shutdown(signal, { exitProcess = false } = {}) {
  if (state.isShuttingDown) return;
  state.isShuttingDown = true;
  state.recoveryController?.abort();
  clearTimeout(state.recoveryRetry);
  state.recoveryRetry = null;

  console.log(`[BrainOS Agent] shutting down (${signal})`);
  if (state.keepAliveInterval) {
    clearInterval(state.keepAliveInterval);
    state.keepAliveInterval = null;
  }

  await Promise.allSettled([
    state.browserServer?.stop(),
    state.commandWatcher?.stop(),
    stopLogRotationService(),
    stopGlobalWatcher(),
    saveLastSeenTimestamp(getLastProcessedTimestamp()),
  ]);

  await replayMissedFileWatcherEvents();

  await Promise.allSettled([
    state.sessionDetector?.flush(),
    stopFileWatcherLogWatcher(),
  ]);

  clearPid();
  state.started = false;

  if (exitProcess) {
    process.exit(0);
  }
}

export async function startAgent() {
  if (state.started) {
    return { status: "running", pid: process.pid };
  }

  state.isShuttingDown = false;
  writePid();

  // register shutdown handlers FIRST — before anything can fail
  process.once("SIGINT", () => shutdown("SIGINT", { exitProcess: true }));
  process.once("SIGTERM", () => shutdown("SIGTERM", { exitProcess: true }));
  process.once("SIGHUP", () => shutdown("SIGHUP", { exitProcess: true }));
  // Windows
  process.on("message", (msg) => { if (msg === "shutdown") shutdown("IPC"); });

  try {

    // Capture candidates before any watcher can create a session for this run.
    const pendingSessionFiles = listPendingSessionFiles();
    const recoveryController = new AbortController();
    state.recoveryController = recoveryController;

    // Session Detector
    const sessionDetector = new SessionDetector({
      onSessionClose: (event) => {
        if (event.type === "session") {
          console.log(`[BrainOS Agent] session closed: ${event.session.id}`);
        }
      },
    });
    state.sessionDetector = sessionDetector;

    // Terminal Watcher
    // replay any events we missed while the agent was offline
    const lastSeen = await getLastSeenTimestamp();
    await replayMissedEvents({
      lastSeen,
      onEvent: (event) => {
        sessionDetector.onEvent(event);
      },
    });

    const commandWatcher = startCommandWatcher({
      onEvent: (event) => {
        sessionDetector.onEvent(event);
      },
    });
    state.commandWatcher = commandWatcher;
    startLogRotationService();

    // File scanner log watcher
    await replayMissedFileWatcherEvents();
    state.fileScannerLogWatcher = startFileWatcherLogWatcher();

    // File watcher
    await startGlobalWatcher({
      onEvent: (event) => {
        sessionDetector.onEvent(event);
      },
    });

    //Application Tracker
    startAppTracker({
      onEvent: (event) => {
        sessionDetector.onEvent(event);
      },
    });

    // Browser event server
    state.browserServer = await startBrowserServer({
      onEvent: (event) => {
        sessionDetector.onEvent(event);
      },
    });

    // signal to the OS and main app that we are fully ready
    markReady();
    state.started = true;
    console.log(`[BrainOS Agent] ready (pid ${process.pid})`);

    void recoverStartupSessions(pendingSessionFiles, recoveryController.signal);

    // keep process alive — nothing else does this
    state.keepAliveInterval = setInterval(() => { }, 1 << 30);

    return { status: "started", pid: process.pid };

  } catch (err) {
    console.error("[BrainOS Agent] startup failed:", err);
    clearPid();
    throw err;
  }
}

async function recoverStartupSessions(files, signal) {
  if (!files.length) return;

  const recover = async () => {
    try {
      const { recovered, posted, trashed } = await recoverMemorySessions(files, { signal });
      if (recovered || posted || trashed) {
        console.log(
          `[BrainOS Agent] recovered memory sessions: closed=${recovered}, posted=${posted}, trashed=${trashed}`
        );
      }
    } catch (error) {
      console.error("[BrainOS Agent] memory recovery failed:", error.message);
    }
  };

  await recover();
  if (!signal.aborted) {
    state.recoveryRetry = setTimeout(() => {
      state.recoveryRetry = null;
      void recover();
    }, 2 * 60_000);
  }
}

export async function stopAgent(reason = "app-quit") {
  await shutdown(reason);
}
