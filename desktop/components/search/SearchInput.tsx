"use client";

import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import type { ModelChoice } from "@/types/providers";
import React, { useRef, KeyboardEvent } from "react";
import { Search, Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";

interface SearchInputProps {
  modelChoice: ModelChoice | null;
  setModelChoice: (choice: ModelChoice | null) => void;
  query: string;
  setQuery: (v: string) => void;
  isLoading: boolean;
  onSearch: (q: string) => void;
  onClear: () => void;
}

export default function SearchInput({
  query,
  modelChoice,
  setModelChoice,
  setQuery,
  isLoading,
  onSearch,
}: SearchInputProps) {
  const { data } = useQuery({
    queryKey: ["chat-model-options"],
    queryFn: async () => {
      const response = await window.electronAPI?.providers?.state();
      return response && "data" in response ? response.data : null;
    },
  });
  const choices = data?.tasks.find(t => t.id === "chat")?.choices ?? [];
  const index = choices.findIndex(c => c.connectionId === modelChoice?.connectionId && c.model === modelChoice.model);
  const label = (c: ModelChoice) => {
    const connection = data?.connections.find(item => item.id === c.connectionId);
    return connection?.name + " / " + c.model;
  };
  const current = data?.active && data.assignments.chat;
  const inputRef = useRef<HTMLInputElement>(null);

  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (!isLoading && e.key === "Enter" && query.trim()) {
      onSearch(query);
    }
  };

  const handleSearchClick = () => {
    if (query.trim()) {
      onSearch(query);
    }
  };

  return (
    <div className="w-full relative group">
      <div className="relative z-10 mb-2 flex items-center gap-2 text-xs text-zinc-400">
        <label htmlFor="chat-model">Chat model</label>
        <select id="chat-model" disabled={isLoading} value={modelChoice ? String(index) : ""}
          onChange={e => setModelChoice(e.target.value ? choices[Number(e.target.value)] : null)}
          className="min-w-0 max-w-[65%] rounded-lg border border-white/10 bg-[#11181f] px-2 py-1.5 text-zinc-200">
          <option value="">Default · {current ? label(current) : "No chat model"}</option>
          {modelChoice && index === -1 && <option value="-1" disabled>Unavailable · choose another model</option>}
          {choices.map((choice, i) => <option key={i} value={i}>{label(choice)}</option>)}
        </select>
        <Link className="ml-auto hover:text-cyan-300" href="/models">Task models</Link>
      </div>
      {/* Ambient glow */}
      <div className="absolute -inset-0.5 bg-linear-to-r from-cyan-500/20 via-transparent to-cyan-500/10 rounded-2xl opacity-0 group-focus-within:opacity-100 transition-opacity duration-300 pointer-events-none blur-sm" />

      <div
        className={cn(
          "relative flex items-center gap-3 rounded-2xl border bg-[#0d0f14]/90 backdrop-blur-xl px-5 py-4 shadow-2xl transition-all duration-200",
          isLoading
            ? "border-cyan-500/30"
            : "border-white/8 focus-within:border-cyan-500/40"
        )}
      >
        {/* Input */}
        <input
          ref={inputRef}
          id="brain-search-input"
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder="Ask anything about your files, sessions, or activity..."
          className="flex-1 bg-transparent text-white text-[15px] placeholder:text-zinc-600 outline-none"
          autoComplete="off"
        />

        {/* Right side controls */}
        <div className="flex items-center gap-2 shrink-0">

          {/* Search submit button */}
          <button
            onClick={handleSearchClick}
            id="brain-search-submit"
            disabled={isLoading || !query.trim()}
            aria-label="Search"
            className={cn(
              "flex items-center justify-center w-9 h-9 rounded-xl font-medium text-sm transition-all duration-200",
              !query.trim()
                ? "bg-white/5 text-zinc-600 cursor-not-allowed"
                : "bg-cyan-400 text-black hover:bg-cyan-300 shadow-[0_0_12px_rgba(34,211,238,0.25)] active:scale-95"
            )}
          >
            {isLoading ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Search className="w-4 h-4" />
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
