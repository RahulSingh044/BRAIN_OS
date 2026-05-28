"use client";

import React, { useRef, KeyboardEvent } from "react";
import { Search, X, Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";

interface SearchInputProps {
  query: string;
  setQuery: (v: string) => void;
  isLoading: boolean;
  onSearch: (q: string) => void;
  onClear: () => void;
}

export default function SearchInput({
  query,
  setQuery,
  isLoading,
  onSearch,
  onClear,
}: SearchInputProps) {
  const inputRef = useRef<HTMLInputElement>(null);

  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter" && query.trim()) {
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
      {/* Ambient glow */}
      <div className="absolute -inset-0.5 bg-gradient-to-r from-cyan-500/20 via-transparent to-cyan-500/10 rounded-2xl opacity-0 group-focus-within:opacity-100 transition-opacity duration-300 pointer-events-none blur-sm" />

      <div
        className={cn(
          "relative flex items-center gap-3 rounded-2xl border bg-[#0d0f14]/90 backdrop-blur-xl px-5 py-4 shadow-2xl transition-all duration-200",
          isLoading
            ? "border-cyan-500/30"
            : "border-white/8 focus-within:border-cyan-500/40"
        )}
      >
        {/* Left search icon */}
        <Search
          className={cn(
            "shrink-0 w-5 h-5 transition-colors duration-200",
            isLoading ? "text-cyan-400 animate-pulse" : "text-zinc-600 group-focus-within:text-cyan-400"
          )}
        />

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
          {/* Loading spinner */}
          {isLoading && (
            <Loader2 className="w-4 h-4 text-cyan-400 animate-spin" />
          )}

          {/* Clear button */}
          {query && (
            <button
              onClick={onClear}
              id="brain-search-clear"
              className="flex items-center justify-center w-6 h-6 rounded-full bg-white/8 hover:bg-white/15 transition-colors text-zinc-500 hover:text-white"
              aria-label="Clear search"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}

          {/* Search submit button */}
          <button
            onClick={handleSearchClick}
            id="brain-search-submit"
            disabled={!query.trim()}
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
