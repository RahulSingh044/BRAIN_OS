import { ipcMain } from "electron";
import { getMemoryTimelineEntries } from "../../lib/memory/sessionStore.js";

const MS_PER_MINUTE = 60 * 1000;
const MS_PER_HOUR = 60 * MS_PER_MINUTE;
const MS_PER_DAY = 24 * MS_PER_HOUR;

const formatClockTime = (value) => {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return "";

    return new Intl.DateTimeFormat("en-US", {
        hour: "numeric",
        minute: "2-digit"
    }).format(date);
};

const formatRelativeTime = (value, now = Date.now()) => {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return "";

    const diff = Math.max(0, now - date.getTime());
    if (diff < MS_PER_MINUTE) return "Just now";
    if (diff < MS_PER_HOUR) {
        const minutes = Math.floor(diff / MS_PER_MINUTE);
        return `${minutes} minute${minutes === 1 ? "" : "s"} ago`;
    }
    if (diff < MS_PER_DAY) {
        const hours = Math.floor(diff / MS_PER_HOUR);
        return `${hours} hour${hours === 1 ? "" : "s"} ago`;
    }
    if (diff < 2 * MS_PER_DAY) return "Yesterday";

    return new Intl.DateTimeFormat("en-US", {
        month: "short",
        day: "numeric"
    }).format(date);
};

const formatDuration = (durationMs) => {
    if (!Number.isFinite(durationMs) || durationMs <= 0) return null;

    const hours = Math.floor(durationMs / MS_PER_HOUR);
    const minutes = Math.max(1, Math.round((durationMs % MS_PER_HOUR) / MS_PER_MINUTE));

    if (hours <= 0) return `${minutes} min`;
    if (minutes <= 0) return `${hours} hr`;
    return `${hours} hr ${minutes} min`;
};

const startOfDay = (date) => new Date(date.getFullYear(), date.getMonth(), date.getDate());

const getGroupLabel = (value, now = new Date()) => {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return "EARLIER";

    const today = startOfDay(now);
    const itemDay = startOfDay(date);
    const dayDiff = Math.round((today.getTime() - itemDay.getTime()) / MS_PER_DAY);

    if (dayDiff === 0) return "TODAY";
    if (dayDiff === 1) return "YESTERDAY";
    if (dayDiff < 7) return "THIS WEEK";

    return new Intl.DateTimeFormat("en-US", {
        month: "long",
        year: "numeric"
    }).format(date).toUpperCase();
};

const getIconKey = (session) => {
    const type = session.session_type ?? session.type ?? "";
    if (type === "browsing") return "browsing";
    if (type === "writing") return "writing";
    if (type === "coding") return "coding";
    return "mixed";
};

const getIconBg = (iconKey) => {
    if (iconKey === "browsing") return "bg-blue-500/10";
    if (iconKey === "writing") return "bg-teal-500/10";
    if (iconKey === "coding") return "bg-cyan-500/10";
    return "bg-emerald-500/10";
};

const getFallbackTitle = (session) => {
    if (session.dominant_app) return `${session.dominant_app} session`;
    if (session.status === "open") return "Activity in progress";
    if (session.type && session.type !== "mixed") return `${session.type} session`;
    return "Desktop activity";
};

const getFooter = (session) => {
    const parts = [];
    if (session.dominant_app) parts.push(session.dominant_app);
    const duration = formatDuration(session.duration_ms);
    if (duration) parts.push(duration);
    if (session.status) parts.push(session.status);

    return parts.length > 0 ? parts.join(" - ") : undefined;
};

const formatTimelineItem = (session, nowMs) => {
    const startedAt = session.started_at ?? Date.now();
    const iconKey = getIconKey(session);

    return {
        id: session.id,
        title: session.title?.trim() || getFallbackTitle(session),
        time: formatRelativeTime(startedAt, nowMs),
        timestamp: formatClockTime(startedAt),
        description: session.summary || session.dominant_dir || "No summary available yet.",
        iconKey,
        iconBg: getIconBg(iconKey),
        type: session.type ?? "mixed",
        footer: getFooter(session),
        isActive: session.status === "open"
    };
};

const formatMemoryTimeline = (sessions) => {
    const now = new Date();
    const nowMs = now.getTime();
    const groups = new Map();

    for (const session of sessions) {
        const label = getGroupLabel(session.started_at, now);
        const item = formatTimelineItem(session, nowMs);

        if (!groups.has(label)) {
            groups.set(label, { label, items: [] });
        }

        groups.get(label).items.push(item);
    }

    return Array.from(groups.values());
};

export function registerSessionIPC() {

    ipcMain.handle('session:memory-timeline', () => {
        try {
            const sessions = getMemoryTimelineEntries();

            return { success: true, data: formatMemoryTimeline(sessions) }
        } catch (err) {
            console.log(err);
            return { success: false, data: null, error: err.message }
        }
    })
}
