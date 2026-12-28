"use client";

import type { ModelChoice } from "@/types/providers";
import { useState, useCallback, useEffect, useRef } from "react";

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

function parseSavedContent(raw: string): PipelineResponse | null {
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && "answer" in parsed) {
      return parsed as PipelineResponse;
    }
    if (parsed && typeof parsed === "object" && "paragraphs" in parsed) {
      const answer = parsed as AnswerPayload;
      return {
        success: true,
        answer,
        confidence: answer.confidence,
        intent: "topic_search",
        strategy: "saved_chat",
        time_range: null,
        plan_source: "fallback",
      };
    }
  } catch {
    return null;
  }
  return null;
}

export function useSearch(
  initialChatId?: string | null,
  options?: { brief?: boolean }
) {
  const brief = options?.brief ?? false;
  const [modelChoice, setModelChoice] = useState<ModelChoice | null>(null);
  const [query, setQuery] = useState<string>("");
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [chatId, setChatId] = useState<string | null>(initialChatId ?? null);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const chatIdRef = useRef<string | null>(initialChatId ?? null);
  const creationPromiseRef = useRef<Promise<{ chatId: string }> | null>(null);
  const conversationEpochRef = useRef(0);

  const loadChat = useCallback(async (nextChatId: string) => {
    const epoch = ++conversationEpochRef.current;
    creationPromiseRef.current = null;
    chatIdRef.current = nextChatId;
    setChatId(nextChatId);
    setModelChoice(null);

    try {
      setIsLoading(true);
      setError(null);
      const res = await window.electronAPI.chats.getChatById(nextChatId);
      if (epoch !== conversationEpochRef.current) return;
      if (!res?.success || !Array.isArray(res.chat?.messages)) {
        setMessages([]);
        return;
      }

      setModelChoice(res.chat.modelChoice ?? null);
      const hydrated = res.chat.messages.map((row): ChatMessage => {
        const base = {
          id: row.id,
          timestamp: new Date(row.created_at).getTime(),
        };

        if (row.role === "user") {
          return {
            ...base,
            role: "user" as const,
            content: String(row.content ?? ""),
          };
        }

        const parsed = parseSavedContent(String(row.content ?? ""));
        return {
          ...base,
          role: "assistant" as const,
          content: parsed ?? {
            success: false,
            answer: {
              response_type: "brief",
              paragraphs: [{ text: String(row.content ?? ""), refs: [] }],
              references: {},
              confidence: "low",
              empty: false,
            },
            confidence: "low",
            intent: "topic_search",
            strategy: "saved_chat",
            time_range: null,
            plan_source: "fallback",
          },
        };
      });

      setMessages(hydrated);
    } catch (err) {
      console.warn("Failed to load chat", err);
      if (epoch === conversationEpochRef.current) {
        setMessages([]);
        setError(err instanceof Error ? err.message : "Failed to load chat");
      }
    } finally {
      if (epoch === conversationEpochRef.current) setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!initialChatId) return;
    let active = true;
    queueMicrotask(() => { if (active) void loadChat(initialChatId); });
    return () => { active = false; };
  }, [initialChatId, loadChat]);

  const ensureChat = useCallback(async (firstMessage: string, epoch: number) => {
    if (chatIdRef.current) {
      return { chatId: chatIdRef.current, firstMessagePersisted: false };
    }

    if (creationPromiseRef.current) {
      const created = await creationPromiseRef.current;
      return { chatId: created.chatId, firstMessagePersisted: false };
    }

    const creation = (async () => {
      const res = await window.electronAPI.chats.createWithFirstMessage(firstMessage);
      if (!res?.success || !res.chatUUID) {
        throw new Error(res?.error ?? "Failed to create chat");
      }

      if (epoch === conversationEpochRef.current) {
        chatIdRef.current = res.chatUUID;
        setChatId(res.chatUUID);
      }
      return { chatId: res.chatUUID };
    })();
    creationPromiseRef.current = creation;

    try {
      const created = await creation;
      return { chatId: created.chatId, firstMessagePersisted: true };
    } finally {
      if (creationPromiseRef.current === creation) {
        creationPromiseRef.current = null;
      }
    }
  }, []);

  const persistMessage = useCallback(async (threadId: string, role: "user" | "assistant", content: string) => {
    try {
      const res = await window.electronAPI.chats.saveMessage(threadId, role, content);
      return Boolean(res?.success);
    } catch (err) {
      console.warn("Failed to persist chat message", err);
      return false;
    }
  }, []);

  const search = useCallback(async (queryString: string) => {
    if (!queryString.trim()) return;

    const epoch = conversationEpochRef.current;

    const userMsg: UserMessage = {
      id: crypto.randomUUID(),
      role: "user",
      content: queryString,
      timestamp: Date.now(),
    };
    setMessages((prev) => [...prev, userMsg]);
    setQuery("");
    setIsLoading(true);
    setError(null);

    try {
      const { chatId: activeChatId, firstMessagePersisted } = await ensureChat(queryString, epoch);
      if (epoch !== conversationEpochRef.current) return;

      if (!firstMessagePersisted) {
        const userMessageSaved = await persistMessage(activeChatId, "user", queryString);
        if (!userMessageSaved) {
          throw new Error("Failed to save your message. Please try again.");
        }
      } else {
        window.dispatchEvent(new Event("brainos:chats-updated"));
      }

      const ipcResult: PipelineResponse = await window.electronAPI.search.query(queryString, activeChatId, brief, modelChoice);
      if (epoch !== conversationEpochRef.current) return;

      if (ipcResult.success) {
        const assistantMsg: AssistantMessage = {
          id: crypto.randomUUID(),
          role: "assistant",
          content: ipcResult,
          timestamp: Date.now(),
        };
        setMessages((prev) => [...prev, assistantMsg]);
        
        // Refresh the sidebar after the planner has suggested a title.
        window.dispatchEvent(new Event("brainos:chats-updated"));
        
        const assistantSaved = await persistMessage(activeChatId, "assistant", JSON.stringify(ipcResult));
        if (!assistantSaved) {
          setError("Search completed, but the response could not be saved to chat history.");
          return;
        }
        setError(null);
      } else {
        setError(ipcResult.error ?? "Unknown error");
      }
    } catch (err) {
      if (epoch === conversationEpochRef.current) {
        setError(err instanceof Error ? err.message : "Unknown error");
      }
    } finally {
      if (epoch === conversationEpochRef.current) setIsLoading(false);
    }
  }, [ensureChat, persistMessage, brief, modelChoice]);

  const clear = useCallback(() => {
    conversationEpochRef.current += 1;
    creationPromiseRef.current = null;
    setMessages([]);
    setQuery("");
    setError(null);
    setIsLoading(false);
    chatIdRef.current = null;
    setChatId(null);
    setModelChoice(null);
    window.electronAPI?.search?.newChat?.();
  }, []);

  return { query, setQuery, modelChoice, setModelChoice, messages, chatId, isLoading, error, search, clear, loadChat };
}
