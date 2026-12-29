import {
    closeSession,
    closeSessionChunk,
    linkChunkEvent,
    observeChunkApps,
    openSession,
    openSessionChunk,
} from "./sessionStore.js";
import { withActivityTransaction } from "../activityDb.js";
import { activeApps } from "../app-session/memory.store.js";

const GAP_TIMEOUT_MS = 60_000;
const CHUNK_INTERVAL_MS = 15 * 60_000;
const MAX_EVENTS_PER_CHUNK = 100;

export class SessionDetector {
    constructor() {
        this.session = null;
        this.chunk = null;
        this.gapTimer = null;
        this.chunkTimer = null;
    }

    onEvent(event) {
        const isApp = event.entryType === "app";
        const timestamp = event.timestamp_ms ?? event.timestamp ?? Date.now();
        if (isApp && event.type === "APPS_OBSERVED") {
            if (this.chunk) {
                withActivityTransaction(() => observeChunkApps(this.chunk.id, activeApps.values(), timestamp));
            }
            return;
        }
        if (!isApp && !event.id) throw new Error("A recorded activity event needs an ID.");

        const { session, chunk } = withActivityTransaction(() => {
            const session = this.session ?? { id: openSession(timestamp), nextIndex: 0 };
            const chunk = this.chunk ?? {
                id: openSessionChunk(session.id, session.nextIndex, timestamp),
                eventCount: 0,
            };
            if (!this.chunk || isApp) {
                observeChunkApps(chunk.id, activeApps.values(), timestamp);
                if (event.type === "APP_CLOSED") observeChunkApps(chunk.id, [event.data], timestamp);
            }
            if (!isApp) linkChunkEvent(chunk.id, event, timestamp);
            return { session, chunk };
        });

        this.session = session;
        if (!this.chunk) {
            this.chunk = chunk;
            this.session.nextIndex++;
            this.chunkTimer = setTimeout(() => this.endChunk(), CHUNK_INTERVAL_MS);
        }
        if (!isApp) this.chunk.eventCount++;
        clearTimeout(this.gapTimer);
        if (this.chunk.eventCount >= MAX_EVENTS_PER_CHUNK) {
            this.endChunk();
        } else {
            this.gapTimer = setTimeout(() => this.endChunk(), GAP_TIMEOUT_MS);
        }
    }

    endChunk(endedAt = Date.now()) {
        if (!this.chunk) return;
        withActivityTransaction(() => {
            observeChunkApps(this.chunk.id, activeApps.values(), endedAt);
            closeSessionChunk(this.chunk.id, endedAt);
        });
        clearTimeout(this.chunkTimer);
        clearTimeout(this.gapTimer);
        this.chunk = null;
    }

    flush() {
        if (!this.session) return;
        const endedAt = Date.now();
        withActivityTransaction(() => {
            if (this.chunk) {
                observeChunkApps(this.chunk.id, activeApps.values(), endedAt);
                closeSessionChunk(this.chunk.id, endedAt);
            }
            closeSession(this.session.id, endedAt);
        });
        clearTimeout(this.chunkTimer);
        clearTimeout(this.gapTimer);
        this.chunk = null;
        this.session = null;
    }
}
