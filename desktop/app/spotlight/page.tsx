"use client";

import { useState, useEffect, useRef, forwardRef } from "react";
import type { AppSearchResponse } from "@/types/global";
import {
  useSearch,
  type PipelineResponse,
  type ChatMessage,
} from "@/lib/useSearch";

/** Flatten a pipeline answer into compact plain text (drops inline [ref:N]). */
function compactText(resp: PipelineResponse): string {
  const paras = resp?.answer?.paragraphs ?? [];
  return paras
    .map((p) =>
      p.text
        .replace(/\[ref:\d+\]/g, "")
        .replace(/\s{2,}/g, " ")
        .trim()
    )
    .filter(Boolean)
    .join("\n\n");
}

export default function SpotlightPage() {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<AppSearchResponse[]>([]);
  const [loading, setLoading] = useState(false);
  // selectedIndex 0 = "Ask BrainOS" row; 1..results.length = app results.
  const [selectedIndex, setSelectedIndex] = useState(0);

  // Spotlight forces brief answers. A fresh chat is started on every visit.
  const { messages, isLoading: chatLoading, error: chatError, search, clear } =
    useSearch(null, { brief: true });

  const inAnswer = messages.length > 0 || chatLoading;

  const inputRef = useRef<HTMLInputElement>(null);
  const transcriptRef = useRef<HTMLDivElement>(null);

  // Focus input on mount
  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  // New chat on every visit: the main process signals a reset when the window
  // is re-shown. Wipe the conversation and the search box back to a clean slate.
  useEffect(() => {
    const handler = window.electronAPI.spotlight.onReset(() => {
      clear();
      setQuery("");
      setResults([]);
      setSelectedIndex(0);
      inputRef.current?.focus();
    });
    return () => window.electronAPI.spotlight.offReset(handler);
  }, [clear]);

  // Keep the transcript pinned to the latest message.
  useEffect(() => {
    const el = transcriptRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages, chatLoading]);

  const runAsk = () => {
    const q = query.trim();
    if (!q) return;
    void search(q);
    setQuery("");
  };

  const resetToSearch = () => {
    clear();
    setQuery("");
    setResults([]);
    setSelectedIndex(0);
    inputRef.current?.focus();
  };

  // Keyboard controls
  useEffect(() => {
    const handleKey = async (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        window.close();
        return;
      }

      if (e.key === "Enter") {
        e.preventDefault();

        // Answer view: Enter sends a follow-up in the same chat.
        if (inAnswer) {
          runAsk();
          return;
        }

        // Empty box, nothing to do → open the main window.
        if (!query.trim()) {
          await window.electronAPI.app.showMainWindow();
          window.close();
          return;
        }

        // Ask row selected (or no app matched) → ask the AI.
        if (selectedIndex === 0 || results.length === 0) {
          runAsk();
          return;
        }

        // An app is selected → launch it.
        const app = results[selectedIndex - 1];
        if (!app) return;
        await window.electronAPI.spotlight.executeApp(app);
        window.close();
        return;
      }

      // Arrow navigation only applies to the app/search list.
      if (inAnswer) return;

      const itemCount = results.length + 1; // +1 for the Ask row

      if (e.key === "ArrowDown") {
        e.preventDefault();
        setSelectedIndex((prev) => (prev >= itemCount - 1 ? 0 : prev + 1));
      }

      if (e.key === "ArrowUp") {
        e.preventDefault();
        setSelectedIndex((prev) => (prev <= 0 ? itemCount - 1 : prev - 1));
      }
    };

    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [results, selectedIndex, inAnswer, query]);

  // Search apps (only while in search view)
  useEffect(() => {
    if (inAnswer) return;

    if (!query.trim()) {
      setResults([]);
      setLoading(false);
      setSelectedIndex(0);
      return;
    }

    setLoading(true);

    const id = setTimeout(async () => {
      try {
        const res = await window.electronAPI.spotlight.searchApps(query);
        setResults(res);
        setSelectedIndex(0); // default to the Ask row
      } catch (err) {
        console.error(err);
        setResults([]);
      } finally {
        setLoading(false);
      }
    }, 150);

    return () => clearTimeout(id);
  }, [query, inAnswer]);

  const handleApplicationOpen = async (app: AppSearchResponse) => {
    await window.electronAPI.spotlight.executeApp(app);
    window.close();
  };

  return (
    <div className="flex h-screen w-screen items-start justify-center bg-transparent pt-[12vh]">
      <div className="relative w-[680px] overflow-hidden rounded-2xl border border-white/[0.08] bg-[#121216]/90 shadow-2xl backdrop-blur-3xl">
        {/* Input */}
        <div
          className={`flex items-center gap-3 px-5 py-[18px] transition-colors ${query || inAnswer ? "border-b border-white/[0.06]" : ""
            }`}
        >
          <svg
            className="h-5 w-5 shrink-0 text-white/40"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <circle cx="11" cy="11" r="8" />
            <path d="m21 21-4.35-4.35" />
          </svg>

          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={inAnswer ? "Ask a follow-up..." : "Ask BrainOS or search apps..."}
            className="flex-1 bg-transparent text-[18px] tracking-tight text-white/90 outline-none placeholder:text-white/20"
          />

          {(query || inAnswer) && (
            <button
              onClick={resetToSearch}
              className="rounded-md bg-white/10 px-2 py-1 text-[11px] font-medium text-white/50 transition-colors hover:bg-white/20 hover:text-white/80"
            >
              {inAnswer ? "New" : "Clear"}
            </button>
          )}
        </div>

        {/* Content */}
        <div className="min-h-0">
          {inAnswer ? (
            <AnswerView
              ref={transcriptRef}
              messages={messages}
              loading={chatLoading}
              error={chatError}
            />
          ) : !query ? (
            <HintBar />
          ) : (
            <div className="max-h-[420px] overflow-y-auto py-2">
              {/* Ask BrainOS row — always first */}
              <button
                onClick={runAsk}
                className={`flex w-full items-center gap-3 px-5 py-3 text-left transition-colors ${selectedIndex === 0
                  ? "bg-white/[0.08]"
                  : "hover:bg-white/[0.05]"
                  }`}
              >
                <span className="flex h-5 w-5 shrink-0 items-center justify-center text-white/50">
                  💬
                </span>
                <span className="text-[15px] text-white/90">
                  Ask BrainOS:{" "}
                  <span className="italic text-white/60">&quot;{query}&quot;</span>
                </span>
                <kbd className="ml-auto flex h-5 items-center justify-center rounded bg-white/[0.05] px-1.5 text-[11px] text-white/40 ring-1 ring-inset ring-white/10">
                  ↵
                </kbd>
              </button>

              {loading ? (
                <div className="flex flex-col items-center justify-center py-6 text-[13px] text-white/40">
                  <div className="mb-2 h-4 w-4 animate-spin rounded-full border-2 border-white/10 border-t-white/40" />
                  <p>Searching apps...</p>
                </div>
              ) : results.length === 0 ? (
                <div className="px-5 py-4 text-[13px] text-white/30">
                  No apps match — press ↵ to ask BrainOS instead.
                </div>
              ) : (
                results.map((app, index) => (
                  <button
                    key={app.id}
                    onClick={() => handleApplicationOpen(app)}
                    className={`flex w-full items-center gap-3 px-5 py-3 text-left transition-colors ${selectedIndex === index + 1
                      ? "bg-white/[0.08]"
                      : "hover:bg-white/[0.05]"
                      }`}
                  >
                    {app.icon ? (
                      <img
                        src={`brainos-icon://${encodeURIComponent(app.icon)}`}
                        alt={app.name}
                        className="h-5 w-5 shrink-0"
                        onError={(e) => {
                          e.currentTarget.style.display = "none";
                        }}
                      />
                    ) : (
                      <div className="h-5 w-5 rounded bg-white/10" />
                    )}
                    <span className="text-[15px] text-white/90">{app.name}</span>
                  </button>
                ))
              )}
            </div>
          )}
        </div>

        {/* Glow */}
        <div className="pointer-events-none absolute inset-0 rounded-2xl ring-1 ring-inset ring-white/[0.05]" />
      </div>
    </div>
  );
}

function HintBar() {
  return (
    <div className="flex gap-5 px-5 py-4 text-[13px] font-medium text-white/25">
      <div className="flex items-center gap-1.5">
        <kbd className="flex h-5 items-center justify-center rounded bg-white/[0.05] px-1.5 text-[11px] text-white/40 ring-1 ring-inset ring-white/10">
          ↵
        </kbd>
        <span>Ask / Open</span>
      </div>
      <div className="flex items-center gap-1.5">
        <kbd className="flex h-5 items-center justify-center rounded bg-white/[0.05] px-1.5 text-[11px] text-white/40 ring-1 ring-inset ring-white/10">
          ↑↓
        </kbd>
        <span>Navigate</span>
      </div>
      <div className="flex items-center gap-1.5">
        <kbd className="flex h-5 items-center justify-center rounded bg-white/[0.05] px-1.5 text-[11px] text-white/40 ring-1 ring-inset ring-white/10">
          ⎋
        </kbd>
        <span>Dismiss</span>
      </div>
    </div>
  );
}

// forwardRef so the parent can keep the transcript scrolled to the bottom.
const AnswerView = forwardRef<
  HTMLDivElement,
  { messages: ChatMessage[]; loading: boolean; error: string | null }
>(function AnswerView({ messages, loading, error }, ref) {
  return (
    <div ref={ref} className="max-h-[420px] space-y-4 overflow-y-auto px-5 py-4">
      {messages.map((msg) =>
        msg.role === "user" ? (
          <div key={msg.id} className="text-[13px] font-medium text-white/40">
            {msg.content}
          </div>
        ) : (
          <div
            key={msg.id}
            className="whitespace-pre-wrap text-[14px] leading-relaxed text-white/85"
          >
            {compactText(msg.content) || "No answer."}
          </div>
        )
      )}

      {loading && (
        <div className="flex items-center gap-2 text-[13px] text-white/40">
          <div className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-white/10 border-t-white/40" />
          <span>Thinking...</span>
        </div>
      )}

      {error && <div className="text-[13px] text-red-400/80">{error}</div>}
    </div>
  );
});
