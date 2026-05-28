"use client";

import React, { useState } from "react";
import { cn, formatRelativeTime } from "@/lib/utils";
import { Copy, Check, ChevronDown, ChevronUp } from "lucide-react";

interface TerminalCardProps {
  command: string;
  cwd: string;
  exit_code: string;
  timestamp_ms: number;
}

const TRUNCATE_LENGTH = 120;

export default function TerminalCard({ command, cwd, exit_code, timestamp_ms }: TerminalCardProps) {
  const [expanded, setExpanded] = useState(false);
  const [copied, setCopied] = useState(false);

  const isLong = command.length > TRUNCATE_LENGTH;
  const displayCommand = isLong && !expanded ? command.slice(0, TRUNCATE_LENGTH) + "…" : command;
  const isSuccess = exit_code === "0";

  const handleClick = async () => {
    try {
      await navigator.clipboard.writeText(command);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // clipboard unavailable
    }
  };

  return (
    <div className="bg-gray-900 border border-gray-700/60 rounded-xl shadow-sm p-4 hover:border-gray-600/70 transition-all duration-200 group">
      {/* Header row */}
      <div className="flex items-start justify-between gap-3 mb-2">
        {/* Command line */}
        <button
          onClick={handleClick}
          title="Click to copy command"
          className="flex-1 text-left min-w-0 group/cmd"
        >
          <p className="font-mono text-sm break-all leading-relaxed">
            <span className="text-zinc-500 select-none">$ </span>
            <span className="text-gray-100 group-hover/cmd:text-white transition-colors">
              {displayCommand}
            </span>
          </p>
        </button>

        {/* Copy + exit code badges */}
        <div className="flex items-center gap-2 shrink-0 ml-2">
          {/* Copy indicator */}
          <div
            className={cn(
              "flex items-center gap-1 text-[11px] font-medium rounded-full px-2 py-0.5 transition-all duration-200",
              copied
                ? "bg-green-500/20 text-green-400 opacity-100"
                : "opacity-0 pointer-events-none"
            )}
          >
            <Check className="w-3 h-3" />
            Copied!
          </div>

          {/* Exit code badge */}
          <span
            className={cn(
              "font-mono text-[11px] font-semibold px-2 py-0.5 rounded-full",
              isSuccess
                ? "bg-green-500/15 text-green-400 border border-green-500/25"
                : "bg-red-500/15 text-red-400 border border-red-500/25"
            )}
          >
            {isSuccess ? "OK" : `exit ${exit_code}`}
          </span>
        </div>
      </div>

      {/* Show more/less toggle */}
      {isLong && (
        <button
          onClick={() => setExpanded((v) => !v)}
          className="flex items-center gap-1 text-[11px] text-zinc-600 hover:text-cyan-400 transition-colors mb-2 font-mono"
        >
          {expanded ? (
            <><ChevronUp className="w-3 h-3" /> Show less</>
          ) : (
            <><ChevronDown className="w-3 h-3" /> Show more</>
          )}
        </button>
      )}

      {/* CWD + timestamp row */}
      <div className="flex items-center justify-between mt-1">
        <p className="font-mono text-xs text-green-700/80 truncate flex-1 pr-4" title={cwd}>
          {cwd}
        </p>
        <p className="text-xs text-zinc-700 shrink-0">{formatRelativeTime(timestamp_ms)}</p>
      </div>
    </div>
  );
}
