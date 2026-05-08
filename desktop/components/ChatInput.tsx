"use client";
import React, { useState, useRef, useEffect } from "react";
import {
  Paperclip,
  Image,
  Mic,
  SendHorizontal,
  X,
  FileText,
  Lightbulb,
  Brain,
  Sparkles,
  Loader2,
  CheckCircle2,
} from "lucide-react";
import { Input } from "./ui/input";
import { checkDocType } from "@/lib/docType";
import { cn } from "@/lib/utils";

interface SearchResult {
  id: string,
  title: string,
  path: string,
  summary: string,
  similarity: number,
  confidence?: string
}

interface Message {
  id: string;
  role: "user" | "assistant";
  content: string;
  results?: SearchResult[];
  status?: "uploading" | "success" | "error";
  timestamp: Date;
}

export default function ChatInput() {
  const [uploadedFile, setUploadedFile] = useState<File | null>(null);
  const [text, setText] = useState("");
  const [messages, setMessages] = useState<Message[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const messagesEndRef = useRef<HTMLDivElement>(null);

  const scrollToBottom = () => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  };

  useEffect(() => {
    scrollToBottom();
  }, [messages, isLoading]);

  const handleSend = async () => {
    if (!text.trim() && !uploadedFile) return;

    const currentQuery = text;
    const currentFile = uploadedFile;

    setText("");
    setUploadedFile(null);

    // 1. Add User Message
    const userMessage: Message = {
      id: Date.now().toString(),
      role: "user",
      content: currentQuery || (currentFile ? `Uploaded file: ${currentFile.name}` : ""),
      timestamp: new Date(),
    };
    setMessages((prev) => [...prev, userMessage]);
    setIsLoading(true);

    try {
      // 2. handle file upload

      if (currentFile) {

        const docType: string = await checkDocType(currentFile);
        const fileContent = await readFileAsText(currentFile);


        if (docType === "image") {
          console.log("Image is detected")
          const token = localStorage.getItem("token"); // Assuming you store the JWT here
          const formData = new FormData();
          formData.append("image", currentFile);
          // formData.append("type", docType);
          const insertImage = await fetch("http://localhost:8000/api/v1/image/insert-image", {
            method: "POST",
            headers: {
              ...(token ? { Authorization: `Bearer ${token}` } : {})
            },
            body: formData
          });
          if (!insertImage.ok) throw new Error("Failed to index image");
        } else {
          const insertRes = await window.electronAPI.notes.semanticInsert([
            {
              title: currentFile.name,
              path: currentFile.name,
              content: fileContent,
            }
          ]);

          if (!insertRes.success) throw new Error(insertRes.message);
        }

        setMessages((prev) => [...prev, {
          id: (Date.now() + 1).toString(),
          role: "assistant",
          content: `Successfully indexed "${currentFile.name}". It is now searchable.`,
          status: "success",
          timestamp: new Date(),
        }]);
      }

      // 3. Handle Search (Only if text query exists)
      if (currentQuery.trim()) {
        const data = await window.electronAPI.notes.search(currentQuery);

        if (!data.success) throw new Error(data.error);

        console.log("Data", data)

        const assistantMessage: Message = {
          id: (Date.now() + 2).toString(),
          role: "assistant",
          content: data.answer || (data.notes && data.notes.length > 0
            ? `I found ${data.notes.length} relevant matches for your query.`
            : "I couldn't find any close matches for that query."),
          results: data.notes || [],
          timestamp: new Date(),
        };

        setMessages((prev) => [...prev, assistantMessage]);
      }
    } catch (err) {
      console.error(err);
      setMessages((prev) => [...prev, {
        id: (Date.now() + 3).toString(),
        role: "assistant",
        content: "Sorry, I encountered an error. Please make sure the backend is running.",
        status: "error",
        timestamp: new Date(),
      }]);
    } finally {
      setIsLoading(false);
    }
  };

  const handleFileOpen = async (filePath: string) => {
    if (!window.electronAPI) return;
    const result = await window.electronAPI.files.open(filePath)
    if (result.success) {
      console.log(`Opened file: ${filePath}`)
    } else {
      console.error(`Failed to open file: ${filePath}`)
    }
  }

  const readFileAsText = (file: File): Promise<string> => {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as string);
      reader.onerror = reject;
      reader.readAsText(file);
    });
  };

  return (
    <main className="flex-1 flex flex-col relative bg-[#0a0c10]/50 backdrop-blur-md overflow-hidden font-sans">
      {/* Background radial glow */}
      <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-full h-full bg-[radial-gradient(circle_at_center,rgba(20,40,50,0.15)_0%,transparent_70%)] pointer-events-none" />

      <div className="flex-1 overflow-y-auto p-6 pt-10 pb-52 scrollbar-hide">
        {messages.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-center max-w-2xl mx-auto animate-in fade-in duration-700">
            {/* Brain Icon with Orbiting Dots */}
            <div className="relative mb-8 group">
              <div className="absolute inset-0 bg-cyan-500/10 blur-[60px] rounded-full scale-150" />
              <div className="relative z-10 w-24 h-24 bg-[#0f1115] border border-white/5 rounded-[32px] flex items-center justify-center shadow-2xl">
                <Brain className="w-10 h-10 text-cyan-400/60" />
              </div>
              {/* Orbits */}
              <div className="absolute top-[-10px] right-[-10px] w-3 h-3 bg-cyan-700/40 rounded-full blur-[1px]" />
              <div className="absolute bottom-[20px] left-[-20px] w-2 h-2 bg-cyan-400/60 rounded-full" />
            </div>

            <h2 className="text-5xl font-bold text-white mb-4 tracking-tight">Brain OS Chat</h2>
            <p className="text-zinc-500 text-lg mb-12 max-w-md font-light">
              Upload files to index them or ask questions to search your memories.
            </p>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 w-full max-w-xl px-4">
              <SuggestionCard
                icon={<Lightbulb size={18} className="text-cyan-400" />}
                title="Summarize my week"
                desc="Analysis from all connected timelines"
                onClick={() => setText("Summarize my week")}
              />
              <SuggestionCard
                icon={<Sparkles size={18} className="text-cyan-400" />}
                title="Draft memory response"
                desc="Synthesize from latest research docs"
                onClick={() => setText("Draft memory response")}
              />
            </div>
          </div>
        ) : (
          <div className="max-w-4xl mx-auto space-y-8 animate-in slide-in-from-bottom-4 duration-500">
            {messages.map((m) => (
              <div key={m.id} className={cn("flex w-full", m.role === "user" ? "justify-end" : "justify-start")}>
                <div className={cn(
                  "max-w-[85%] px-6 py-4 rounded-[24px]",
                  m.role === "user" ? "bg-cyan-500 text-[#050505] font-medium shadow-[0_0_20px_rgba(6,182,212,0.2)]" : "bg-white/[0.03] border border-white/10 text-zinc-100 backdrop-blur-md"
                )}>
                  <div className="flex items-start gap-3">
                    {m.status === "success" && <CheckCircle2 size={16} className="text-emerald-400 mt-1" />}
                    <p className="text-[15px] leading-relaxed">{m.content}</p>
                  </div>
                  {m.role === "assistant" && m.results && m.results.length > 0 && (
                    <div className="mt-4 space-y-2">
                      {m.results.map((result) => (
                        <button
                          key={`${m.id}-${result.id}`}
                          onClick={() => handleFileOpen(result.path)}
                          className="block w-full rounded-lg border border-white/10 bg-black/20 px-3 py-2 text-left transition-colors hover:border-cyan-400/40 hover:bg-cyan-400/5"
                        >
                          <div className="flex items-center gap-2 text-xs font-medium text-cyan-200">
                            <FileText size={13} />
                            <span className="truncate">{result.title || result.path}</span>
                          </div>
                          <p className="mt-1 truncate text-[11px] text-zinc-500">{result.path}</p>
                          {result.summary && (
                            <p className="mt-2 line-clamp-2 text-xs leading-relaxed text-zinc-300">{result.summary}</p>
                          )}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            ))}
            {isLoading && (
              <div className="flex justify-start">
                <div className="bg-white/[0.03] border border-white/5 rounded-full px-4 py-2 flex items-center gap-3">
                  <Loader2 size={14} className="animate-spin text-cyan-400" />
                  <span className="text-[10px] text-zinc-500 font-mono tracking-widest uppercase">Thinking</span>
                </div>
              </div>
            )}
            <div ref={messagesEndRef} />
          </div>
        )}
      </div>

      {/* Input Module */}
      <div className="absolute bottom-0 left-0 right-0 p-8 pointer-events-none">
        <div className="max-w-3xl mx-auto w-full pointer-events-auto">
          {uploadedFile && (
            <div className="flex items-center justify-between rounded-xl border border-cyan-500/20 bg-cyan-950/20 px-4 py-2 mb-3">
              <div className="flex items-center gap-2">
                <FileText className="h-4 w-4 text-cyan-400" />
                <span className="text-xs text-white truncate max-w-[200px]">{uploadedFile.name}</span>
              </div>
              <button onClick={() => setUploadedFile(null)} className="text-zinc-500 hover:text-white"><X size={14} /></button>
            </div>
          )}

          <div className="rounded-[24px] border border-white/10 bg-[#12141a]/90 backdrop-blur-3xl p-4 pl-6 shadow-2xl relative overflow-hidden group">
            {/* Input Inner Glow */}
            <div className="absolute inset-0 bg-gradient-to-r from-cyan-500/[0.02] to-transparent pointer-events-none" />

            <textarea
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && !e.shiftKey && (e.preventDefault(), handleSend())}
              placeholder="Message your brain..."
              rows={1}
              className="w-full bg-transparent text-white text-[16px] placeholder:text-zinc-600 outline-none resize-none py-1"
            />

            <div className="flex items-center justify-between mt-2 pt-2 border-t border-white/5">
              <div className="flex gap-5">
                <FileInput
                  id="file"
                  accept=".txt,.md,.js,.ts,.tsx,.py,.c,.cpp,.h,.json"
                  icon={<Paperclip className="h-4 w-4" />}
                  label="Upload Text"
                  onSelect={setUploadedFile}
                />
                <FileInput
                  id="image"
                  accept="image/*"
                  icon={<Image className="h-4 w-4" />}
                  label="Image"
                  onSelect={setUploadedFile}
                />
                <FileInput
                  id="audio"
                  accept="audio/*"
                  icon={<Mic className="h-4 w-4" />}
                  label="Voice"
                  onSelect={setUploadedFile}
                />
              </div>

              <div className="flex items-center gap-4">
                <button
                  onClick={() => handleSend()}
                  disabled={(!text.trim() && !uploadedFile) || isLoading}
                  className="h-10 w-10 flex items-center justify-center rounded-xl bg-cyan-400 text-black hover:bg-cyan-300 transition-all disabled:opacity-20 shadow-[0_0_15px_rgba(34,211,238,0.3)]"
                >
                  <SendHorizontal size={18} />
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </main>
  );
}

/* ------------------ */
/* Reusable File Btn  */
/* ------------------ */
function FileInput({
  id,
  accept,
  icon,
  label,
  onSelect,
}: {
  id: string;
  accept: string;
  icon: React.ReactNode;
  label: string;
  onSelect: (file: File | null) => void;
}) {
  return (
    <label className="cursor-pointer flex items-center gap-2 text-xs text-gray-400 hover:text-white transition-colors group">
      <span className="group-hover:text-cyan-500 transition-colors">{icon}</span>
      {label}
      <Input
        id={id}
        type="file"
        accept={accept}
        className="hidden"
        onChange={(e) => onSelect(e.target.files?.[0] || null)}
      />
    </label>
  );
}

const SuggestionCard = ({ icon, title, desc, onClick }: any) => (
  <button onClick={onClick} className="flex flex-col text-left p-5 rounded-2xl bg-white/[0.02] border border-white/5 hover:bg-white/[0.04] hover:border-white/10 transition-all group">
    <div className="mb-3 p-2 bg-white/[0.03] w-fit rounded-lg">{icon}</div>
    <h4 className="text-white text-sm font-semibold mb-1">{title}</h4>
    <p className="text-xs text-zinc-500 leading-snug">{desc}</p>
  </button>
);
