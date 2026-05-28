"use client";

import { useState, useCallback } from "react";

// ---------------------------------------------------------------------------
// Types — aligned with the AnswerPayload from pipeline.js
// ---------------------------------------------------------------------------

export interface ReferenceObject {
  type: "file" | "session" | "terminal" | "browser";
  // file
  node_id?: string;
  path?: string;
  name?: string;
  summary?: string;
  modified_ts?: number | null;
  // session
  session_id?: string;
  title?: string;
  session_type?: string;
  dominant_app?: string;
  started_at?: number | null;
  ended_at?: number | null;
  duration_ms?: number | null;
  // terminal
  id?: string;
  command?: string;
  cwd?: string;
  exit_code?: string;
  timestamp_ms?: number | null;
  // browser
  url?: string;
  duration?: number | null;
}

export interface Paragraph {
  text: string;
  refs: string[];
}

export interface AnswerPayload {
  response_type: "detailed" | "brief";
  paragraphs: Paragraph[];
  references: Record<string, ReferenceObject>;
  confidence: "high" | "medium" | "low";
  empty: boolean;
}

/** Full PipelineResponse shape returned by answerQuery via IPC */
export interface PipelineResponse {
  success: boolean;
  answer: AnswerPayload;
  confidence: "high" | "medium" | "low";
  intent: string;
  strategy: string;
  time_range: { from_ms: number; to_ms: number; label: string } | null;
  plan_source: "llm" | "fallback";
  error?: string;
}

// ---------------------------------------------------------------------------
// Chat message types
// ---------------------------------------------------------------------------

export interface UserMessage {
  id: string;
  role: "user";
  content: string;
  timestamp: number;
}

export interface AssistantMessage {
  id: string;
  role: "assistant";
  content: PipelineResponse;
  timestamp: number;
}

export type ChatMessage = UserMessage | AssistantMessage;

// ---------------------------------------------------------------------------
// Hook
// ---------------------------------------------------------------------------

export function useSearch() {
  const [query, setQuery] = useState<string>("");
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const search = useCallback(async (queryString: string) => {
    if (!queryString.trim()) return;

    // 1. Append user message immediately
    const userMsg: UserMessage = {
      id: crypto.randomUUID(),
      role: "user",
      content: queryString,
      timestamp: Date.now(),
    };
    setMessages((prev) => [...prev, userMsg]);

    // 2. Clear input immediately (do not wait for response)
    setQuery("");

    // 3. Fire search
    setIsLoading(true);
    setError(null);

    try {
      const ipcResult: PipelineResponse = await (window as any).electronAPI.search.query(queryString);

      if (ipcResult.success) {
        const assistantMsg: AssistantMessage = {
          id: crypto.randomUUID(),
          role: "assistant",
          content: ipcResult,
          timestamp: Date.now(),
        };
        setMessages((prev) => [...prev, assistantMsg]);
        setError(null);
      } else {
        setError(ipcResult.error ?? "Unknown error");
      }
    } catch (err: any) {
      setError(err?.message ?? "Unknown error");
    } finally {
      setIsLoading(false);
    }
  }, []);

  const clear = useCallback(() => {
    setMessages([]);
    setQuery("");
    setError(null);
    setIsLoading(false);
  }, []);

  return { query, setQuery, messages, isLoading, error, search, clear };
}
