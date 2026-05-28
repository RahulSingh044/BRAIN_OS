"use client";

import React, { useState } from "react";
import { cn, formatRelativeTime } from "@/lib/utils";
import { FileText, Code2, Image as ImageIcon, File, Copy, Check } from "lucide-react";

interface FileCardProps {
  path: string;
  name: string;
  summary: string;
  modified_ts: number | null;
  relevance_note: string;
}

function getFileIcon(name: string) {
  const ext = name.split(".").pop()?.toLowerCase() ?? "";
  if (["js", "ts", "tsx", "jsx", "py", "java", "c", "cpp", "go", "rs", "rb"].includes(ext)) {
    return <Code2 className="w-4 h-4 text-cyan-400" />;
  }
  if (["pdf", "doc", "docx", "txt", "md"].includes(ext)) {
    return <FileText className="w-4 h-4 text-amber-400" />;
  }
  if (["png", "jpg", "jpeg", "gif", "svg", "webp", "bmp"].includes(ext)) {
    return <ImageIcon className="w-4 h-4 text-purple-400" />;
  }
  return <File className="w-4 h-4 text-zinc-400" />;
}

export default function FileCard({ path, name, summary, modified_ts, relevance_note }: FileCardProps) {
  const [copied, setCopied] = useState(false);

  const handleClick = async () => {
    try {
      await navigator.clipboard.writeText(path);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // clipboard unavailable
    }
  };

  return (
    <button
      onClick={handleClick}
      className="w-full text-left bg-[#0d0f14] border border-white/8 rounded-xl shadow-sm p-4 hover:shadow-md hover:border-cyan-500/20 hover:bg-[#111318] transition-all duration-200 group relative"
    >
      {/* Copied tooltip */}
      <div
        className={cn(
          "absolute top-3 right-3 flex items-center gap-1 text-[11px] font-medium rounded-full px-2 py-1 transition-all duration-200",
          copied
            ? "bg-green-500/15 text-green-400 opacity-100 translate-y-0"
            : "opacity-0 -translate-y-1 pointer-events-none"
        )}
      >
        <Check className="w-3 h-3" />
        Copied!
      </div>

      {/* Header */}
      <div className="flex items-center gap-3 mb-2">
        <div className="flex items-center justify-center w-8 h-8 rounded-lg bg-white/5 shrink-0">
          {getFileIcon(name)}
        </div>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold text-white truncate">{name}</p>
          <p
            className="font-mono text-xs text-zinc-500 truncate"
            title={path}
          >
            {path}
          </p>
        </div>
        {/* Copy hint */}
        <Copy className="w-3.5 h-3.5 text-zinc-700 group-hover:text-cyan-500 transition-colors shrink-0 opacity-0 group-hover:opacity-100" />
      </div>

      {/* Summary */}
      {summary && (
        <p className="text-gray-400 text-sm leading-relaxed mb-2 line-clamp-3">{summary}</p>
      )}

      {/* Relevance note */}
      {relevance_note && (
        <p className="text-xs italic text-zinc-600 mb-2">{relevance_note}</p>
      )}

      {/* Footer */}
      {modified_ts && (
        <p className="text-xs text-zinc-600 text-right">{formatRelativeTime(modified_ts)}</p>
      )}
    </button>
  );
}
