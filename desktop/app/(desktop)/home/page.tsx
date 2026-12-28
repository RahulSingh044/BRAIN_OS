'use client';

import React, { useEffect, useRef } from "react";
import { Brain, Zap, Clock, FolderSearch, Terminal } from "lucide-react";
import { useSearch, type ChatMessage, type AssistantMessage } from "@/lib/useSearch";
import SearchInput from "@/components/search/SearchInput";
import SearchResults from "@/components/search/SearchResults";

// ---------------------------------------------------------------------------
// Suggestion chip
// ---------------------------------------------------------------------------
function SuggestionChip({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      className="text-xs text-zinc-400 border border-white/8 bg-white/[0.02] hover:bg-white/[0.06] hover:border-cyan-500/20 hover:text-cyan-300 rounded-full px-4 py-1.5 transition-all duration-150 active:scale-95"
    >
      {label}
    </button>
  );
}

// ---------------------------------------------------------------------------
// User bubble
// ---------------------------------------------------------------------------
function UserBubble({ content }: { content: string }) {
  return (
    <div className="flex justify-end">
      <div className="max-w-[70%] bg-white/[0.06] border border-white/8 rounded-2xl rounded-tr-sm px-4 py-3">
        <p className="text-sm text-gray-200 leading-relaxed">{content}</p>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Assistant response bubble
// ---------------------------------------------------------------------------
function AssistantBubble({ msg }: { msg: AssistantMessage }) {
  const { content } = msg;
  return (
    <div className="flex justify-start">
      <div className="w-full max-w-2xl">
        <SearchResults
          response={content}
          intent={content.intent}
          strategy={content.strategy}
          timeRange={content.time_range}
        />
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Loading indicator
// ---------------------------------------------------------------------------
function LoadingBubble() {
  return (
    <div className="flex justify-start">
      <div className="bg-white/[0.03] border border-white/5 rounded-full self-start px-4 py-2.5 flex items-center gap-3">
        <span className="flex gap-1">
          {[0, 1, 2].map((i) => (
            <span
              key={i}
              className="w-1.5 h-1.5 bg-cyan-400 rounded-full animate-bounce"
              style={{ animationDelay: `${i * 120}ms` }}
            />
          ))}
        </span>
        <span className="text-[11px] text-zinc-500 font-mono tracking-widest uppercase">
          Searching your memory
        </span>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------
export default function HomePage() {
  const { query, setQuery, modelChoice, setModelChoice, messages, isLoading, error, search, clear } = useSearch();

  const bottomRef = useRef<HTMLDivElement>(null);
  const threadRef = useRef<HTMLDivElement>(null);

  const runSearch = (q: string) => {
    search(q);
  };

  // Auto-scroll to bottom on every new message or loading state change
  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, isLoading]);

  // Reset search state on "New Query" click from sidebar
  useEffect(() => {
    const handleNewQueryEvent = () => {
      clear();
    };
    window.addEventListener("brainos:new-query", handleNewQueryEvent);
    return () => {
      window.removeEventListener("brainos:new-query", handleNewQueryEvent);
    };
  }, [clear]);

  const suggestions = [
    "What did I work on yesterday?",
    "Find my React components",
    "Show last Python scripts",
    "What sites did I visit today?",
    "Recent terminal commands",
  ];

  const hasMessages = messages.length > 0;

  return (
    <div className="flex-1 flex flex-col bg-[#0a0c10]/50 backdrop-blur-md overflow-hidden">
      {/* Radial ambient glow */}
      <div className="absolute top-1/3 left-1/2 -translate-x-1/2 -translate-y-1/2 w-150 h-100 bg-[radial-gradient(ellipse_at_center,rgba(20,80,80,0.12)_0%,transparent_70%)] pointer-events-none" />

      {/* ── Chat thread area ── */}
      <div
        ref={threadRef}
        className="flex-1 overflow-y-auto scrollbar-hide px-8 pt-8 pb-4"
      >
        {/* Empty / welcome state */}
        {!hasMessages && !isLoading && (
          <div className="h-full flex flex-col items-center justify-center text-center max-w-2xl mx-auto gap-8 animate-in fade-in duration-500">
            <div className="relative">
              <div className="absolute inset-0 bg-cyan-500/10 blur-[60px] rounded-full scale-150 pointer-events-none" />
              <div className="relative w-20 h-20 bg-[#0f1115] border border-white/5 rounded-[28px] flex items-center justify-center shadow-2xl">
                <Brain className="w-9 h-9 text-cyan-400/70" />
              </div>
              <div className="absolute -top-1 -right-1 w-3 h-3 bg-cyan-500/40 rounded-full blur-[1px]" />
              <div className="absolute bottom-4 -left-3 w-2 h-2 bg-cyan-400/60 rounded-full" />
            </div>

            <div>
              <h1 className="text-4xl font-bold text-white mb-3 tracking-tight">Brain OS Search</h1>
              <p className="text-zinc-500 text-base font-light max-w-md">
                Ask anything about your files, sessions, browser history, and terminal activity.
              </p>
            </div>

            {/* Suggestion chips */}
            <div className="flex flex-wrap items-center justify-center gap-2">
              {suggestions.map((s) => (
                <SuggestionChip key={s} label={s} onClick={() => runSearch(s)} />
              ))}
            </div>

            {/* Feature hints */}
            <div className="grid grid-cols-2 gap-3 w-full max-w-md mt-2">
              {[
                { icon: FolderSearch, label: "Files & Documents" },
                { icon: Clock, label: "Session History" },
                { icon: Terminal, label: "Terminal Commands" },
                { icon: Zap, label: "Browser Activity" },
              ].map(({ icon: Icon, label }) => (
                <div
                  key={label}
                  className="flex items-center gap-2 rounded-xl border border-white/5 bg-white/2 px-4 py-3 text-xs text-zinc-600"
                >
                  <Icon className="w-3.5 h-3.5 text-zinc-700" />
                  {label}
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Message thread */}
        {hasMessages && (
          <div className="max-w-2xl mx-auto flex flex-col gap-6">
            {messages.map((msg) => (
              msg.role === "user" ? (
                <UserBubble key={msg.id} content={msg.content as string} />
              ) : (
                <AssistantBubble key={msg.id} msg={msg as AssistantMessage} />
              )
            ))}

            {/* Loading indicator */}
            {isLoading && <LoadingBubble />}

            {/* Error state (non-fatal, shown inline) */}
            {error && !isLoading && (
              <div className="rounded-xl border border-red-500/20 bg-red-500/5 px-5 py-4">
                <p className="text-red-400 text-sm font-medium mb-1">Search failed</p>
                <p className="text-red-500/70 text-xs font-mono">{error}</p>
              </div>
            )}

            {/* Bottom sentinel for auto-scroll */}
            <div ref={bottomRef} />
          </div>
        )}

        {/* Initial loading (before any messages) */}
        {!hasMessages && isLoading && (
          <div className="max-w-2xl mx-auto mt-8 flex flex-col gap-4 animate-in fade-in duration-300">
            <LoadingBubble />
            {[1, 2, 3].map((i) => (
              <div key={i} className="bg-white/[0.02] border border-white/5 rounded-xl h-20 animate-pulse" />
            ))}
            <div ref={bottomRef} />
          </div>
        )}
      </div>

      {/* ── Sticky search bar ── */}
      <div className="border-t border-white/5 bg-[#0a0c10]/80 backdrop-blur-xl px-8 py-5">
        <div className="max-w-2xl mx-auto">
          <SearchInput
            modelChoice={modelChoice} setModelChoice={setModelChoice}
            query={query}
            setQuery={setQuery}
            isLoading={isLoading}
            onSearch={runSearch}
            onClear={clear}
          />
        </div>
      </div>
    </div>
  );
}