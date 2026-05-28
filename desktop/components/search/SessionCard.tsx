"use client";

import React from "react";
import { cn, formatDuration, formatSessionTime } from "@/lib/utils";

interface SessionCardProps {
  title: string;
  summary: string;
  session_type: "coding" | "browsing" | "writing" | "mixed";
  dominant_app: string;
  started_at: number;
  ended_at: number | null;
  duration_ms: number | null;
}

const SESSION_TYPE_STYLES: Record<string, string> = {
  coding:   "bg-blue-500/15 text-blue-300 border border-blue-500/20",
  browsing: "bg-purple-500/15 text-purple-300 border border-purple-500/20",
  writing:  "bg-green-500/15 text-green-300 border border-green-500/20",
  mixed:    "bg-zinc-500/15 text-zinc-300 border border-zinc-500/20",
};

function AppAvatar({ name }: { name: string | null }) {
  const initials = (name ?? "")
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? "")
    .join("");

  return (
    <div className="w-7 h-7 rounded-lg bg-gradient-to-br from-cyan-500/20 to-blue-500/20 border border-white/10 flex items-center justify-center shrink-0">
      <span className="text-[10px] font-bold text-cyan-300">{initials || "?"}</span>
    </div>
  );
}

export default function SessionCard({
  title,
  summary,
  session_type,
  dominant_app,
  started_at,
  ended_at,
  duration_ms,
}: SessionCardProps) {
  const isActive = ended_at === null;

  return (
    <div className="bg-[#0d0f14] border border-white/8 rounded-xl shadow-sm p-4 hover:shadow-md hover:border-white/12 transition-all duration-200">
      {/* Header row */}
      <div className="flex items-start justify-between gap-3 mb-2">
        <div className="flex items-center gap-2 flex-1 min-w-0">
          <AppAvatar name={dominant_app} />
          <div className="min-w-0">
            <h3 className="text-sm font-semibold text-white truncate">{title || "Untitled session"}</h3>
            <p className="text-[11px] text-zinc-500 truncate">{dominant_app ?? "Unknown app"}</p>
          </div>
        </div>

        {/* Right side badges */}
        <div className="flex items-center gap-2 shrink-0">
          <span
            className={cn(
              "text-[10px] font-medium px-2 py-0.5 rounded-full capitalize",
              SESSION_TYPE_STYLES[session_type] ?? SESSION_TYPE_STYLES.mixed
            )}
          >
            {session_type}
          </span>
          {isActive ? (
            <span className="flex items-center gap-1 text-[10px] font-medium px-2 py-0.5 rounded-full bg-green-500/15 text-green-400 border border-green-500/20">
              <span className="w-1.5 h-1.5 rounded-full bg-green-400 animate-pulse" />
              Active
            </span>
          ) : (
            duration_ms != null && (
              <span className="text-[10px] font-mono text-zinc-500 bg-white/5 px-2 py-0.5 rounded-full">
                {formatDuration(duration_ms)}
              </span>
            )
          )}
        </div>
      </div>

      {/* Summary */}
      {summary && (
        <p className="text-sm text-zinc-400 leading-relaxed mb-3 line-clamp-3">{summary}</p>
      )}

      {/* Footer — start time */}
      <p className="text-xs text-zinc-600">{formatSessionTime(started_at)}</p>
    </div>
  );
}
