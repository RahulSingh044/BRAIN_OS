"use client";

import React, { useState, useRef } from "react";
import { cn } from "@/lib/utils";
import {
  Clock,
  FileText,
  Globe,
  Search,
} from "lucide-react";
import type { AnswerPayload, ReferenceObject, PipelineResponse } from "@/lib/useSearch";

// ---------------------------------------------------------------------------
// Utilities
// ---------------------------------------------------------------------------

/** Relative time from a ms timestamp */
function relativeTime(ms: number | null): string {
  if (!ms) return "unknown time";
  const diff = Date.now() - ms;
  const secs = Math.floor(diff / 1000);
  if (secs < 60) return `${secs}s ago`;
  const mins = Math.floor(secs / 60);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  return `${days}d ago`;
}

/** Format ms duration as "1h 23m" */
function formatDuration(ms: number | null): string {
  if (!ms) return "";
  const totalSecs = Math.floor(ms / 1000);
  const h = Math.floor(totalSecs / 3600);
  const m = Math.floor((totalSecs % 3600) / 60);
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m`;
}

/** Format ms as "Mon 14 Apr, 2:30 PM" */
function formatSessionTime(ms: number | null): string {
  if (!ms) return "unknown";
  const d = new Date(ms);
  return d.toLocaleDateString("en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
  }) + ", " + d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
}

/** Segment type for inline ref parsing */
type Segment =
  | { type: "text"; content: string }
  | { type: "ref"; key: string; reference: ReferenceObject };

/** Split paragraph text into text/ref segments */
function parseInlineRefs(text: string, references: Record<string, ReferenceObject>): Segment[] {
  const parts = text.split(/(\[ref:\d+\])/g);
  const segments: Segment[] = [];
  for (const part of parts) {
    const match = part.match(/^\[ref:(\d+)\]$/);
    if (match) {
      const key = `ref:${match[1]}`;
      const reference = references[key];
      if (reference) {
        segments.push({ type: "ref", key, reference });
      } else {
        segments.push({ type: "text", content: part });
      }
    } else if (part) {
      segments.push({ type: "text", content: part });
    }
  }
  return segments;
}

/** Short label for a reference chip */
function chipLabel(ref: ReferenceObject): string {
  switch (ref.type) {
    case "file":     return ref.name ?? "file";
    case "session":  return (ref.title ?? "session").slice(0, 20);
    case "terminal": return (ref.command ?? ">_").slice(0, 18);
    case "browser":  return (ref.title ?? "browser").slice(0, 20);
  }
}

// ---------------------------------------------------------------------------
// Tooltip content
// ---------------------------------------------------------------------------

function FileTooltip({ ref: r }: { ref: ReferenceObject }) {
  return (
    <div className="space-y-1.5">
      <p className="font-mono text-[11px] text-blue-300 break-all">{(r as any).path}</p>
      {(r as any).summary && (
        <p className="text-[11px] text-gray-300 leading-relaxed">{(r as any).summary}</p>
      )}
      {(r as any).modified_ts && (
        <p className="text-[10px] text-gray-500">Modified {relativeTime((r as any).modified_ts)}</p>
      )}
    </div>
  );
}

function SessionTooltip({ ref: r }: { ref: ReferenceObject }) {
  return (
    <div className="space-y-1.5">
      <p className="text-[12px] font-semibold text-white">{(r as any).title}</p>
      <div className="flex items-center gap-1.5">
        <span className="text-[10px] bg-purple-900/50 text-purple-300 px-1.5 py-0.5 rounded-full">
          {(r as any).session_type}
        </span>
        {(r as any).dominant_app && (
          <span className="text-[11px] text-gray-400">{(r as any).dominant_app}</span>
        )}
      </div>
      {(r as any).started_at && (
        <p className="text-[10px] text-gray-500">{formatSessionTime((r as any).started_at)}</p>
      )}
      {(r as any).duration_ms && (
        <p className="text-[10px] text-gray-500">Duration: {formatDuration((r as any).duration_ms)}</p>
      )}
    </div>
  );
}

function TerminalTooltip({ ref: r }: { ref: ReferenceObject }) {
  const exitCode = (r as any).exit_code;
  return (
    <div className="space-y-1.5">
      <p className="font-mono text-[11px] text-gray-200 break-all">{(r as any).command}</p>
      {(r as any).cwd && (
        <p className="font-mono text-[11px] text-green-400/70">{(r as any).cwd}</p>
      )}
      <div className="flex items-center gap-2">
        <span
          className={cn(
            "text-[10px] px-1.5 py-0.5 rounded-full",
            exitCode === "0" || exitCode === 0
              ? "bg-green-900/50 text-green-300"
              : "bg-red-900/50 text-red-300"
          )}
        >
          exit {exitCode ?? "0"}
        </span>
        {(r as any).timestamp_ms && (
          <span className="text-[10px] text-gray-500">{relativeTime((r as any).timestamp_ms)}</span>
        )}
      </div>
    </div>
  );
}

function BrowserTooltip({ ref: r }: { ref: ReferenceObject }) {
  return (
    <div className="space-y-1.5">
      <p className="text-[12px] font-semibold text-white">{(r as any).title}</p>
      <p className="font-mono text-[10px] text-gray-400 break-all">{(r as any).url}</p>
      <div className="flex items-center gap-2">
        {(r as any).duration && (
          <span className="text-[10px] text-gray-500">
            {formatDuration((r as any).duration)}
          </span>
        )}
        {(r as any).timestamp_ms && (
          <span className="text-[10px] text-gray-500">{relativeTime((r as any).timestamp_ms)}</span>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Toast
// ---------------------------------------------------------------------------

function useToast() {
  const [toasts, setToasts] = useState<{ id: string; msg: string }[]>([]);

  const show = (msg: string) => {
    const id = Math.random().toString(36).slice(2);
    setToasts((prev) => [...prev, { id, msg }]);
    setTimeout(() => setToasts((prev) => prev.filter((t) => t.id !== id)), 2500);
  };

  const ToastContainer = () => (
    <div className="fixed bottom-6 left-1/2 -translate-x-1/2 flex flex-col items-center gap-2 z-[9999] pointer-events-none">
      {toasts.map((t) => (
        <div
          key={t.id}
          className="bg-[#1e2028] border border-white/10 text-white text-sm px-4 py-2 rounded-xl shadow-2xl animate-in fade-in slide-in-from-bottom-2 duration-200"
        >
          {t.msg}
        </div>
      ))}
    </div>
  );

  return { show, ToastContainer };
}

// ---------------------------------------------------------------------------
// RefChip — inline & footer variant
// ---------------------------------------------------------------------------

type RefChipVariant = "inline" | "footer";

const TYPE_ICON = {
  file: <FileText className="w-3 h-3" />,
  session: <Clock className="w-3 h-3" />,
  terminal: <span className="font-mono text-[10px] leading-none">&gt;_</span>,
  browser: <Globe className="w-3 h-3" />,
};

const TYPE_COLORS: Record<string, { base: string; hover: string; border: string }> = {
  file:     { base: "bg-blue-900/40 text-blue-300",     hover: "hover:bg-blue-900/60",    border: "border-blue-700/40" },
  session:  { base: "bg-purple-900/40 text-purple-300", hover: "hover:bg-purple-900/60",  border: "border-purple-700/40" },
  terminal: { base: "bg-zinc-800 text-zinc-300",        hover: "hover:bg-zinc-700",        border: "border-zinc-600/40" },
  browser:  { base: "bg-green-900/40 text-green-300",   hover: "hover:bg-green-900/60",   border: "border-green-700/40" },
};

interface RefChipProps {
  refKey: string;
  reference: ReferenceObject;
  variant: RefChipVariant;
  onAction: (ref: ReferenceObject) => void;
}

function RefChip({ refKey, reference, variant, onAction }: RefChipProps) {
  const [tooltipVisible, setTooltipVisible] = useState(false);
  const tooltipRef = useRef<HTMLDivElement>(null);
  const colors = TYPE_COLORS[reference.type] ?? TYPE_COLORS.file;
  const label = chipLabel(reference);

  const tooltipContent = () => {
    switch (reference.type) {
      case "file":     return <FileTooltip ref={reference} />;
      case "session":  return <SessionTooltip ref={reference} />;
      case "terminal": return <TerminalTooltip ref={reference} />;
      case "browser":  return <BrowserTooltip ref={reference} />;
    }
  };

  return (
    <span className="relative inline-flex">
      <button
        onClick={() => onAction(reference)}
        onMouseEnter={() => setTooltipVisible(true)}
        onMouseLeave={() => setTooltipVisible(false)}
        className={cn(
          "inline-flex items-center gap-1 rounded-full text-xs font-medium cursor-pointer transition-colors duration-150",
          colors.base,
          colors.hover,
          variant === "inline"
            ? "px-2 py-0.5 mx-0.5 align-baseline"
            : `px-2.5 py-1 border ${colors.border}`
        )}
      >
        {TYPE_ICON[reference.type]}
        <span className="max-w-[140px] truncate">{label}</span>
      </button>

      {/* Tooltip */}
      {tooltipVisible && (
        <div
          ref={tooltipRef}
          className="absolute bottom-full left-1/2 -translate-x-1/2 mb-2 z-50 w-52 rounded-xl bg-[#1a1c24] border border-white/10 shadow-2xl p-3 pointer-events-none"
        >
          {tooltipContent()}
          <div className="absolute top-full left-1/2 -translate-x-1/2 w-2 h-2 bg-[#1a1c24] border-b border-r border-white/10 rotate-45 -mt-1" />
        </div>
      )}
    </span>
  );
}

// ---------------------------------------------------------------------------
// Meta row
// ---------------------------------------------------------------------------

function ConfidenceBadge({ level }: { level: "high" | "medium" | "low" }) {
  const styles = {
    high:   "bg-green-900/40 text-green-300 border border-green-700/40",
    medium: "bg-amber-900/40 text-amber-300 border border-amber-700/40",
    low:    "bg-zinc-800 text-zinc-400 border border-zinc-700/40",
  };
  return (
    <span className={cn("text-xs font-semibold px-2 py-0.5 rounded-full capitalize", styles[level])}>
      {level} confidence
    </span>
  );
}

function Pill({ label }: { label: string }) {
  return (
    <span className="bg-white/[0.06] text-zinc-300 border border-white/10 text-xs px-2 py-0.5 rounded-full font-medium">
      {label}
    </span>
  );
}

interface MetaRowProps {
  confidence: "high" | "medium" | "low";
  intent?: string;
  strategy?: string;
  timeRange?: { from_ms: number; to_ms: number; label: string } | null;
}

function MetaRow({ confidence, intent, strategy, timeRange }: MetaRowProps) {
  return (
    <div className="flex items-center flex-wrap gap-2 mb-4">
      <ConfidenceBadge level={confidence} />
      {intent && <Pill label={intent.replace(/_/g, " ")} />}
      {strategy && <Pill label={strategy.replace(/_/g, " ")} />}
      {timeRange?.label && (
        <span className="flex items-center gap-1 text-xs text-zinc-400 bg-white/5 px-2 py-0.5 rounded-full">
          <Clock className="w-3 h-3" />
          {timeRange.label}
        </span>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Paragraph renderer
// ---------------------------------------------------------------------------

interface ParagraphBlockProps {
  text: string;
  refs: string[];
  references: Record<string, ReferenceObject>;
  onChipAction: (ref: ReferenceObject) => void;
}

function ParagraphBlock({ text, refs, references, onChipAction }: ParagraphBlockProps) {
  const segments = parseInlineRefs(text, references);
  const footerRefs = refs.filter((k) => references[k]);

  return (
    <div className="mb-6">
      {/* Prose with inline chips */}
      <p className="text-zinc-200 text-base leading-relaxed">
        {segments.map((seg, i) =>
          seg.type === "text" ? (
            <span key={i}>{seg.content}</span>
          ) : (
            <RefChip
              key={i}
              refKey={seg.key}
              reference={seg.reference}
              variant="inline"
              onAction={onChipAction}
            />
          )
        )}
      </p>

      {/* Footer chips */}
      {footerRefs.length > 0 && (
        <div className="flex flex-wrap gap-2 mt-3 pt-3 border-t border-white/[0.06]">
          {footerRefs.map((key) => (
            <RefChip
              key={key}
              refKey={key}
              reference={references[key]}
              variant="footer"
              onAction={onChipAction}
            />
          ))}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Empty state
// ---------------------------------------------------------------------------

function EmptyState({ narrative }: { narrative: string }) {
  return (
    <div className="w-full flex flex-col items-center justify-center py-16 text-center gap-4">
      <div className="w-14 h-14 rounded-2xl bg-white/[0.04] border border-white/8 flex items-center justify-center">
        <Search className="w-6 h-6 text-zinc-500" />
      </div>
      <div>
        <p className="text-zinc-400 text-sm font-medium mb-1">Nothing found</p>
        <p className="text-zinc-500 text-sm max-w-sm leading-relaxed">{narrative}</p>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Main component
// ---------------------------------------------------------------------------

interface SearchResultsProps {
  response: PipelineResponse;
  intent?: string;
  strategy?: string;
  timeRange?: { from_ms: number; to_ms: number; label: string } | null;
}

export default function SearchResults({ response, intent, strategy, timeRange }: SearchResultsProps) {
  const { show, ToastContainer } = useToast();

  // Resolve the AnswerPayload — the IPC response sets answer as the AnswerPayload
  const answer: AnswerPayload = (response as any).answer ?? response;
  const { paragraphs = [], references = {}, confidence, empty } = answer;

  const resolvedIntent   = intent   ?? (response as any).intent;
  const resolvedStrategy = strategy ?? (response as any).strategy;
  const resolvedRange    = timeRange ?? (response as any).time_range;

  const handleChipAction = async (ref: ReferenceObject) => {
    switch (ref.type) {
      case "file":
        try {
          await navigator.clipboard.writeText((ref as any).path ?? "");
          show("Path copied!");
        } catch {
          show("Could not copy path");
        }
        break;
      case "session":
        show(`${(ref as any).title} · ${(ref as any).started_at ? relativeTime((ref as any).started_at) : ""}`);
        break;
      case "terminal":
        try {
          await navigator.clipboard.writeText((ref as any).command ?? "");
          show("Command copied!");
        } catch {
          show("Could not copy command");
        }
        break;
      case "browser":
        try {
          await (window as any).electronAPI.shell.openExternal((ref as any).url);
        } catch {
          show("Could not open URL");
        }
        break;
    }
  };

  return (
    <>
      <ToastContainer />
      <div className="w-full animate-in fade-in duration-300">
        {/* Meta row */}
        <MetaRow
          confidence={confidence ?? "low"}
          intent={resolvedIntent}
          strategy={resolvedStrategy}
          timeRange={resolvedRange}
        />

        {/* Empty state */}
        {empty && paragraphs.length > 0 ? (
          <EmptyState narrative={paragraphs[0].text} />
        ) : (
          <div>
            {paragraphs.map((para, i) => (
              <ParagraphBlock
                key={i}
                text={para.text}
                refs={para.refs ?? []}
                references={references}
                onChipAction={handleChipAction}
              />
            ))}
          </div>
        )}
      </div>
    </>
  );
}
