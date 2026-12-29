import watcher from "@parcel/watcher";
import os from "os";
import fs from "fs";
import path from "path";
import crypto from "crypto";

let subscription = null;
let broadcastEvent = null;

function normalizePath(inputPath) {
  const resolved = path.resolve(inputPath);
  return process.platform === "win32" ? resolved.toLowerCase() : resolved;
}

function isPathInside(candidatePath, parentPath) {
  const candidate = normalizePath(candidatePath);
  const parent = normalizePath(parentPath);
  return candidate === parent || candidate.startsWith(`${parent}${path.sep}`);
}

const PLATFORM_PROFILE_DIR_NAMES = {
  win32: [
    "AppData", "Application Data", "Cookies", "Local Settings", "NetHood", "PrintHood",
    "Recent", "SendTo", "Start Menu", "Templates",
  ],
  darwin: [
    "Library",
  ],
  linux: [
    "snap",
  ],
};

const GENERATED_DIR_NAMES = new Set([
  "__pycache__",
  ".cache",
  ".electron",
  ".git",
  ".gradle",
  ".next",
  ".npm",
  ".parcel-cache",
  ".pnpm-store",
  ".pytest_cache",
  ".turbo",
  ".vscode",
  "build",
  "cache",
  "coverage",
  "dist",
  "indexeddb",
  "leveldb",
  "log",
  "logs",
  "node_modules",
  "out",
  "target",
  "temp",
  "tmp",
]);

const NOISY_EXTENSIONS = [
  ".bak",
  ".cache",
  ".crdownload",
  ".db",
  ".db-journal",
  ".download",
  ".dmp",
  ".idx",
  ".indexeddb",
  ".journal",
  ".ldb",
  ".lock",
  ".log",
  ".log1",
  ".log2",
  ".part",
  ".sqlite",
  ".sqlite3",
  ".swp",
  ".tmp",
  ".vscdb",
  ".vscdb-journal",
];

const NOISY_FILE_NAMES = new Set([
  "desktop.ini",
  "thumbs.db",
  "ntuser.dat.log1",
  "ntuser.dat.log2",
]);

const NOISY_FILE_PREFIXES = [
  "manifest",
  "network persistent state",
  "quotamanager",
  "secure preferences",
];

function splitPathSegments(filePath) {
  return path
    .normalize(filePath)
    .split(path.sep)
    .filter(Boolean);
}

function isHiddenSegment(segment) {
  return segment.length > 1 && segment.startsWith(".");
}

function getProfileIgnoreDirs(home) {
  const dirNames = PLATFORM_PROFILE_DIR_NAMES[process.platform] || [];
  return dirNames.map((dirName) => path.join(home, dirName));
}

function isGeneratedOrHiddenPath(filePath, home) {
  const segments = splitPathSegments(path.relative(home, filePath));

  return segments.some((segment) => {
    const normalizedSegment = segment.toLowerCase();

    return isHiddenSegment(segment) || GENERATED_DIR_NAMES.has(normalizedSegment);
  });
}

function isNoisyFile(filePath) {
  const lowerPath = filePath.toLowerCase();
  const lowerName = path.basename(lowerPath);

  return (
    NOISY_EXTENSIONS.some((extension) => lowerPath.endsWith(extension)) ||
    NOISY_FILE_NAMES.has(lowerName) ||
    NOISY_FILE_PREFIXES.some((prefix) => lowerName.startsWith(prefix))
  );
}

function shouldIgnoreEventPath(filePath, { home, ignoredDirs }) {
  if (ignoredDirs.some((dir) => isPathInside(filePath, dir))) {
    return true;
  }

  if (isGeneratedOrHiddenPath(filePath, home)) {
    return true;
  }

  return isNoisyFile(filePath);
}

export async function startGlobalWatcher({ onEvent, ...options } = {}) {
  if (subscription) return;

  const home = os.homedir();
  broadcastEvent = typeof options.broadcast === "function" ? options.broadcast : null;

  const ignoredDirs = [
    ...getProfileIgnoreDirs(home),
  ].filter(fs.existsSync);

  try {
    subscription = await watcher.subscribe(
      home,
      (err, events) => {
        if (err) return console.error("[WATCHER ERROR]", err.message);

        const entries = events
          .filter(event => !shouldIgnoreEventPath(event.path, { home, ignoredDirs }))
          .map(event => ({
            id: crypto.randomUUID(),
            entryType: "file",
            type: normalizeEvent(event.type),
            path: event.path,
            name: path.basename(event.path),
            dir: path.dirname(event.path),
            timestamp_ms: Date.now(),
          }));

        for (const entry of entries) {
          try {
            onEvent?.(entry);
          } catch (error) {
            console.error("[WATCHER] Could not handle file event:", error.message);
          }
          broadcastEvent?.("watch:event", entry);
        }
      },
      { ignore: ignoredDirs },
    );

    console.log(`[WATCHER] Started on ${process.platform} -> ${home}`);
    console.log(`[WATCHER] Ignoring ${ignoredDirs.length} top-level directories plus hidden/generated paths`);
  } catch (err) {
    subscription = null;
    console.error("[WATCHER] Failed to start:", err.message);
    throw err;
  }
}

export async function stopGlobalWatcher() {
  if (subscription) {
    await subscription.unsubscribe();
    subscription = null;
    broadcastEvent = null;
    console.log("[WATCHER] Stopped");
  }
}

function normalizeEvent(type) {
  switch (type) {
    case "create": return "CREATED";
    case "update": return "MODIFIED";
    case "delete": return "DELETED";
    default:       return type.toUpperCase();
  }
}

export function isWatcherRunning() {
  return subscription !== null;
}
