import fs from "fs";
import path from "path";
import { openSession, closeSession } from "./sessionStore.js";
import { postSession, chunkSession } from "./postSession.js";
import { FILE_WATCHER_LOG, MEMORY_SESSION } from "../paths.js";
import { activeApps } from "../app-session/memory.store.js";

const GAP_TIMEOUT_MS = 1 * 60 * 1000;
const CHUNK_INTERVAL_MS = 15 * 60 * 1000;
const MAX_EVENTS_PER_CHUNK = 100;
const FILE_WATCHER_DRAIN_WARN_MS = 30_000;
const FILE_WATCHER_DRAIN_POLL_MS = 500;

function sessionFilePath(sessionId) {
  return path.join(MEMORY_SESSION, `${sessionId}.json`);
}

function serializeChunk(chunk) {
  return {
    ...chunk,
    dirs:  chunk.dirs  instanceof Set ? [...chunk.dirs]           : (chunk.dirs  ?? []),
    files: chunk.files instanceof Set ? [...chunk.files]          : (chunk.files ?? []),
    apps:  chunk.apps  instanceof Map ? [...chunk.apps.values()]  : (chunk.apps  ?? []),
  };
}

function serializeSession(session) {
  return {
    ...session,
    dirs:   Array.isArray(session.dirs)  ? session.dirs  : [...(session.dirs  ?? [])],
    files:  Array.isArray(session.files) ? session.files : [...(session.files ?? [])],
    chunks: (session.chunks ?? []).map(serializeChunk),
  };
}

function writeSessionFile(session, patch = {}) {
  const filePath = session.sessionFilePath ?? sessionFilePath(session.id);
  const payload = {
    version: 1,
    status: "open",
    updatedAt: Date.now(),
    ...patch,
    session: serializeSession({ ...session, sessionFilePath: filePath }),
  };
  fs.writeFileSync(filePath, JSON.stringify(payload, null, 2), "utf8");
  return filePath;
}

function readFileWatcherLog() {
  try {
    if (!fs.existsSync(FILE_WATCHER_LOG)) return [];
    const raw = fs.readFileSync(FILE_WATCHER_LOG, "utf8").trim();
    if (!raw) return [];
    const entries = JSON.parse(raw);
    return Array.isArray(entries) ? entries : [];
  } catch (err) {
    console.warn("[Session] failed to read file watcher log:", err.message);
    return [];
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForFileWatcherLogToDrain() {
  const startedAt = Date.now();
  let warned = false;
  while (true) {
    if (readFileWatcherLog().length === 0) return true;
    if (!warned && Date.now() - startedAt >= FILE_WATCHER_DRAIN_WARN_MS) {
      warned = true;
      console.warn("[Session] waiting for file watcher log to drain before closing session");
    }
    await sleep(FILE_WATCHER_DRAIN_POLL_MS);
  }
}

export class SessionDetector {
  constructor({ onSessionClose } = {}) {
    this._onSessionClose = onSessionClose;
    this._currentSession = null;
    this._currentChunk = null;
    this._currentChunkIndex = -1;
    this._gapTimer = null;
    this._chunkTimer = null;
    this._closing = false;
    this._eventQueue = [];
    this._processingQueue = false;
    this._chunkPromises = new Set();
  }

  onEvent(event) {
    if (this._closing) return;

    this._eventQueue.push(event);
    if (!this._processingQueue) {
      this._processingQueue = true;
      setImmediate(() => this._drainEventQueue());
    }
  }

  _drainEventQueue() {
    const nextEvent = this._eventQueue.shift();
    if (!nextEvent) {
      this._processingQueue = false;
      return;
    }

    try {
      if (!this._currentSession) {
        this._startSession(nextEvent);
      } else if (!this._currentChunk) {
        this._startChunk(nextEvent);
      } else {
        this._extendChunk(nextEvent);
      }
      this._resetGapTimer();
    } catch (err) {
      console.error("[Session] event handling failed:", err.message);
    }

    if (this._eventQueue.length > 0) {
      setImmediate(() => this._drainEventQueue());
    } else {
      this._processingQueue = false;
    }
  }

  _startSession(event = {}) {
    const startedAt = event.timestamp_ms ?? event.timestamp ?? Date.now();
    this._currentSession = {
      id: openSession(),
      startedAt,
      chunks: [],
    };
    this._currentSession.sessionFilePath = writeSessionFile(this._currentSession);
    this._startChunk(event);
    console.log(`[Session] opened ${this._currentSession.id}`);
  }

  _startChunk(event = {}) {
    const startedAt = event.timestamp_ms ?? event.timestamp ?? Date.now();
    const eventDir = event.cwd ?? event.dir ?? null;
    this._currentChunk = {
      id: this._currentSession.id,
      startedAt,
      events: event.entryType !== "app" ? [event] : [],
      dirs: new Set(eventDir ? [eventDir] : []),
      files: new Set(event.path ? [event.path] : []),
      apps: new Map(activeApps),  // capture current app states at chunk start
    };
    this._currentChunkIndex = this._currentSession.chunks.length;
    this._currentSession.chunks.push(this._currentChunk);
    writeSessionFile(this._currentSession);
    this._startChunkTimer();
  }

  _extendChunk(event) {
    if (event.entryType !== "app") this._currentChunk.events.push(event);
    else this._currentChunk.apps.set(event.data.pid, event.data);  // update app states on each app event
    if (event.cwd) this._currentChunk.dirs.add(event.cwd);
    if (event.dir) this._currentChunk.files.add(event.dir);
    if (event.path) this._currentChunk.files.add(event.path);

    this._currentSession.chunks[this._currentChunkIndex] = this._currentChunk;
    writeSessionFile(this._currentSession);

    if (this._currentChunk.events.length >= MAX_EVENTS_PER_CHUNK) {
      this._closeChunk("Max Events Reached");
    }
  }

  _resetGapTimer() {
    clearTimeout(this._gapTimer);
    this._gapTimer = setTimeout(() => {
      this._closeChunk("gap");
    }, GAP_TIMEOUT_MS);
  }

  _startChunkTimer() {
    clearInterval(this._chunkTimer);
    this._chunkTimer = setInterval(() => {
      this._closeChunk("timeout");
    }, CHUNK_INTERVAL_MS);
  }

  _closeChunk(reason = "chunk") {
    if (!this._currentSession || !this._currentChunk) return;

    clearTimeout(this._gapTimer);
    clearInterval(this._chunkTimer);
    this._chunkTimer = null;

    const closedChunk = {
      ...this._currentChunk,
      endedAt: Date.now(),
      reason,
      dominantDir: this._dominantDir()
    };

    const chunkIndex = this._currentChunkIndex;
    this._currentSession.chunks[chunkIndex] = closedChunk;
    writeSessionFile(this._currentSession);

    this._currentChunk = null;
    this._currentChunkIndex = -1;

    if (closedChunk.events.length > 0 && closedChunk.reason !== "shutdown") {
      // Process chunk asynchronously to avoid blocking the detector
      const p = chunkSession(this._currentSession.sessionFilePath, chunkIndex)
        .catch(err => console.error("[Session] chunkSession failed:", err.message))
        .finally(() => {
          this._chunkPromises?.delete(p);
        });
      this._chunkPromises?.add(p);
    }
  }

  async _closeSession(reason) {
    if (!this._currentSession || this._closing) return;
    this._closing = true;

    if (this._currentChunk) {
      this._closeChunk(reason);
    }

    if (this._chunkPromises && this._chunkPromises.size > 0) {
      await Promise.allSettled(Array.from(this._chunkPromises));
    }

    const drained = await waitForFileWatcherLogToDrain();

    const closed = {
      ...this._currentSession,
      endedAt: Date.now(),
      reason
    };

    closed.sessionFilePath = writeSessionFile(closed, {
      status: "closed",
      closedAt: closed.endedAt,
      fileWatcherLogDrained: drained,
    });

    closeSession(closed);

    this._onSessionClose?.({ type: "session", session: closed, sessionFilePath: closed.sessionFilePath });

    const sessionFilePath = closed.sessionFilePath;
    this._currentSession = null;
    this._closing = false;

    if (closed.reason !== "shutdown") {
      postSession(sessionFilePath).catch(err => {
        console.error("[Session] postSession failed:", err.message);
      });
    }
  }

  _dominantDir() {
    if (!this._currentChunk?.dirs.size) return null;
    return [...this._currentChunk.dirs][0];
  }

  async flush() {
    clearTimeout(this._gapTimer);
    clearInterval(this._chunkTimer);

    while (this._eventQueue.length > 0) {
      this._drainEventQueue();
    }

    if (this._currentSession) {
      await this._closeSession("shutdown");
    }
  }
}
