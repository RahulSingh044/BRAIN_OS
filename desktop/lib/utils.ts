import { clsx, type ClassValue } from "clsx"
import { twMerge } from "tailwind-merge"



export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

// ── Relative time ────────────────────────────────────────────────────────────────

/** Returns a human-readable relative time string from an epoch-ms timestamp. */
export function formatRelativeTime(timestamp_ms: number | null): string {
  if (timestamp_ms == null) return "";
  const now = Date.now();
  const diffMs = now - timestamp_ms;
  const diffSec = Math.floor(diffMs / 1000);
  const diffMin = Math.floor(diffMs / 60_000);
  const diffH = Math.floor(diffMs / 3_600_000);
  const diffD = Math.floor(diffMs / 86_400_000);

  if (diffSec < 60) return "just now";
  if (diffMin < 60) return `${diffMin} minute${diffMin !== 1 ? "s" : ""} ago`;
  if (diffH < 24) return `${diffH} hour${diffH !== 1 ? "s" : ""} ago`;
  if (diffD < 30) return `${diffD} day${diffD !== 1 ? "s" : ""} ago`;
  return new Date(timestamp_ms).toLocaleDateString();
}

// ── Duration formatter ──────────────────────────────────────────────────────────

/** Formats a duration in milliseconds as e.g. "2h 15m", "45m", "30s", or "< 1m". */
export function formatDuration(ms: number | null): string {
  if (ms == null || ms < 0) return "";
  const totalSec = Math.floor(ms / 1000);
  if (totalSec < 60) return totalSec > 0 ? `${totalSec}s` : "< 1m";
  const minutes = Math.floor(totalSec / 60) % 60;
  const hours = Math.floor(totalSec / 3600);
  const parts: string[] = [];
  if (hours > 0) parts.push(`${hours}h`);
  if (minutes > 0) parts.push(`${minutes}m`);
  return parts.length > 0 ? parts.join(" ") : "< 1m";
}

// ── Session time formatter ───────────────────────────────────────────────────────

/** Returns "Mon 14 Apr, 2:30 PM" using the user's locale. */
export function formatSessionTime(epoch_ms: number | null): string {
  if (epoch_ms == null) return "";
  const d = new Date(epoch_ms);
  const weekday = d.toLocaleDateString(undefined, { weekday: "short" });
  const day = d.getDate();
  const month = d.toLocaleDateString(undefined, { month: "short" });
  const time = d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  return `${weekday} ${day} ${month}, ${time}`;
}