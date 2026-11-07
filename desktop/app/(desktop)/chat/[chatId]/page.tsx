'use client';

import { useParams } from "next/navigation";
import React, { useEffect, useRef } from "react";
import { useSearch, type AssistantMessage } from "@/lib/useSearch";
import SearchInput from "@/components/search/SearchInput";
import SearchResults from "@/components/search/SearchResults";

function UserBubble({ content }: { content: string }) {
  return (
    <div className="flex justify-end">
      <div className="max-w-[70%] bg-white/6 border border-white/8 rounded-2xl rounded-tr-sm px-4 py-3">
        <p className="text-sm text-gray-200 leading-relaxed">{content}</p>
      </div>
    </div>
  );
}

function AssistantBubble({ msg }: { msg: AssistantMessage }) {
  return (
    <div className="flex justify-start">
      <div className="w-full max-w-2xl">
        <SearchResults
          response={msg.content}
          intent={msg.content.intent}
          strategy={msg.content.strategy}
          timeRange={msg.content.time_range}
        />
      </div>
    </div>
  );
}

function LoadingBubble() {
  return (
    <div className="flex justify-start">
      <div className="bg-white/3 border border-white/5 rounded-full self-start px-4 py-2.5 flex items-center gap-3">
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

export default function ChatPage() {
  const params = useParams<{ chatId: string }>();
  const chatId = params?.chatId ?? null;
  const { query, setQuery, messages, isLoading, error, search, clear, loadChat } = useSearch(chatId);
  const bottomRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, isLoading]);

  useEffect(() => {
    if (chatId) {
      void loadChat(chatId);
    }
  }, [chatId, loadChat]);

  return (
    <div className="flex-1 flex flex-col bg-[#0a0c10]/50 backdrop-blur-md overflow-hidden">
      <div className="flex-1 overflow-y-auto scrollbar-hide px-8 pt-8 pb-4">
        <div className="max-w-2xl mx-auto flex flex-col gap-6">
          {messages.map((msg) => (
            msg.role === "user" ? (
              <UserBubble key={msg.id} content={msg.content as string} />
            ) : (
              <AssistantBubble key={msg.id} msg={msg as AssistantMessage} />
            )
          ))}

          {isLoading && <LoadingBubble />}

          {error && !isLoading && (
            <div className="rounded-xl border border-red-500/20 bg-red-500/5 px-5 py-4">
              <p className="text-red-400 text-sm font-medium mb-1">Search failed</p>
              <p className="text-red-500/70 text-xs font-mono">{error}</p>
            </div>
          )}

          <div ref={bottomRef} />
        </div>
      </div>

      <div className="border-t border-white/5 bg-[#0a0c10]/80 backdrop-blur-xl px-8 py-5">
        <div className="max-w-2xl mx-auto">
          <SearchInput
            query={query}
            setQuery={setQuery}
            isLoading={isLoading}
            onSearch={(q) => search(q)}
            onClear={clear}
          />
        </div>
      </div>
    </div>
  );
}
