"use client";

import React, { useState } from "react";
import { Globe } from "lucide-react";
import { formatRelativeTime, formatDuration } from "@/lib/utils";

interface BrowserCardProps {
  title: string;
  url: string;
  duration: number | null;
  timestamp_ms: number;
}

function getDomain(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return "";
  }
}

function FaviconImg({ url }: { url: string }) {
  const [errored, setErrored] = useState(false);
  const domain = getDomain(url);

  if (!domain || errored) {
    return <Globe className="w-5 h-5 text-zinc-500" />;
  }

  return (
    <img
      src={`https://www.google.com/s2/favicons?domain=${domain}&sz=32`}
      alt=""
      width={20}
      height={20}
      className="w-5 h-5 rounded-sm object-contain"
      onError={() => setErrored(true)}
    />
  );
}

export default function BrowserCard({ title, url, duration, timestamp_ms }: BrowserCardProps) {
  const handleClick = () => {
    if (typeof (window as any).electronAPI?.shell?.openExternal === "function") {
      (window as any).electronAPI.shell.openExternal(url);
    }
  };

  // Duration in BrowserResult is seconds (from browser_events.duration column)
  const durationMs = duration != null ? duration * 1000 : null;
  const durationLabel =
    durationMs != null
      ? durationMs < 60_000
        ? "< 1m"
        : formatDuration(durationMs)
      : null;

  return (
    <button
      onClick={handleClick}
      className="w-full text-left bg-[#0d0f14] border border-white/8 rounded-xl shadow-sm p-4 hover:shadow-md hover:border-purple-500/20 hover:bg-[#111318] transition-all duration-200 group"
    >
      {/* Header */}
      <div className="flex items-center gap-3 mb-2">
        <div className="flex items-center justify-center w-8 h-8 rounded-lg bg-white/5 shrink-0">
          <FaviconImg url={url} />
        </div>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold text-white truncate group-hover:text-purple-200 transition-colors">
            {title || getDomain(url) || "Untitled page"}
          </p>
          <p
            className="font-mono text-xs text-zinc-500 truncate"
            title={url}
          >
            {url}
          </p>
        </div>
        {durationLabel && (
          <span className="text-[11px] text-zinc-500 font-mono bg-white/5 px-2 py-0.5 rounded-full shrink-0">
            {durationLabel}
          </span>
        )}
      </div>

      {/* Footer */}
      <div className="flex justify-end">
        <p className="text-xs text-zinc-600">{formatRelativeTime(timestamp_ms)}</p>
      </div>
    </button>
  );
}
