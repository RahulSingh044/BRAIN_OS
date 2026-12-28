"use client";
import React, { useState, useEffect, startTransition } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Plus,
  MessageSquare,
  Calendar,
  FileText,
  StickyNote,
  Mic,
  Image as ImageIcon,
  Download,
  Brain,
  ChevronDown,
  ChevronRight,
  MessageCircle,
  Pencil,
  PanelLeftClose,
  PanelLeft,
} from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  DialogFooter,
} from "@/components/ui/dialog";
import { Button } from "./ui/button";
import { cn } from "@/lib/utils";
import { useRouter, usePathname } from "next/navigation";

interface RecentChat {
  id: string;
  title: string;
  timestamp: string;
}

/** SQLite stores created_at as a UTC "YYYY-MM-DD HH:MM:SS" string. */
function formatRelativeTime(createdAt?: string): string {
  if (!createdAt) return "";
  const then = new Date(createdAt.replace(" ", "T") + "Z").getTime();
  if (Number.isNaN(then)) return "";
  const diffSec = Math.max(0, (Date.now() - then) / 1000);
  if (diffSec < 60) return "now";
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h`;
  if (diffSec < 604800) return `${Math.floor(diffSec / 86400)}d`;
  return `${Math.floor(diffSec / 604800)}w`;
}

const Sidebar = () => {
  const router = useRouter();
  const pathname = usePathname();
  const queryClient = useQueryClient();

  const [editing, setEditing] = useState<{ id: string; title: string } | null>(null);
  const [renameError, setRenameError] = useState("");
  const [isCollapsed, setIsCollapsed] = useState(false);
  const [fileLoading, setFileLoading] = useState(false);
  const [open, setOpen] = useState(false);
  const [scanProgress, setScanProgress] = useState<number | null>(null);
  const [currentScanFile, setCurrentScanFile] = useState<string>("");
  const [scanDone, setScanDone] = useState(false);
  const [isChatExpanded, setIsChatExpanded] = useState(true);

  // Active state derived from route
  const isNewQueryMode = pathname === "/" || pathname === "/home";
  const activeTab = isNewQueryMode ? "home" : pathname.split("/")[1] || "home";
  const currentChatId = pathname.startsWith("/chat/")
    ? pathname.split("/")[2]
    : null;

  // Query for Recent Chats
  const { data: recentChats = [] } = useQuery<RecentChat[]>({
    queryKey: ["recent-chats"],
    queryFn: async () => {
      const res = await window.electronAPI?.chats?.getRecentChats?.();
      if (res?.success && Array.isArray(res.chats)) {
        // DB returns { id, title, created_at }; the UI shows a relative timestamp.
        return res.chats.map((c) => ({
          id: c.id,
          title: c.title || "Untitled chat",
          timestamp: formatRelativeTime(c.created_at),
        }));
      }
      return [];
    },
    staleTime: 1000 * 60,
  });

  useEffect(() => {
    const refreshRecentChats = () => {
      void queryClient.invalidateQueries({ queryKey: ["recent-chats"] });
    };
    window.addEventListener("brainos:chats-updated", refreshRecentChats);
    return () => window.removeEventListener("brainos:chats-updated", refreshRecentChats);
  }, [queryClient]);

  const { data: filesCount = 0 } = useQuery({
    queryKey: ["files-count"],
    queryFn: async () => {
      const res = await window.electronAPI?.files?.getFilesCount?.();
      return res?.success && typeof res.count === "number" ? res.count : 0;
    },
    staleTime: 1000 * 60,
    gcTime: 1000 * 60 * 5,
  });

  const { data: imagesCount = 0 } = useQuery({
    queryKey: ["images-count"],
    queryFn: async () => {
      const res = await window.electronAPI?.files?.getImagesCount?.();
      return res?.success && typeof res.count === "number" ? res.count : 0;
    },
    staleTime: 1000 * 60,
    gcTime: 1000 * 60 * 5,
  });

  const refreshFilesCount = () => {
    queryClient.invalidateQueries({ queryKey: ["files-count"] });
    queryClient.invalidateQueries({ queryKey: ["images-count"] });
  };

  const handleNewQuery = React.useCallback(() => {
    if (pathname === "/home") {
      window.dispatchEvent(new CustomEvent("brainos:new-query"));
      return;
    }

    startTransition(() => {
      router.push("/home");
    });
  }, [pathname, router]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && ["n", "k"].includes(event.key.toLowerCase())) {
        event.preventDefault();
        handleNewQuery();
      }
    };

    // Add the event listener when the component mounts
    window.addEventListener("keydown", handleKeyDown);

    // Clean up the listener when the component unmounts to prevent memory leaks
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [handleNewQuery]);

  useEffect(() => {
    let handler: unknown;
    if (window.electronAPI?.files?.onScanProgress) {
      handler = window.electronAPI.files.onScanProgress((data) => {
        setScanProgress(data.progress);
        if (data.currentFile) setCurrentScanFile(data.currentFile);
      });
    }
    return () => {
      if (window.electronAPI?.files?.removeScanProgress) {
        window.electronAPI.files.removeScanProgress(handler);
      }
    };
  }, []);

  const handleCancelScan = async () => {
    if (window.electronAPI?.files?.cancelScan) {
      await window.electronAPI.files.cancelScan();
      setScanProgress(null);
      setCurrentScanFile("");
      setScanDone(false);
      setFileLoading(false);
    }
  };

  const handleDone = () => {
    setScanDone(false);
    setScanProgress(null);
    setCurrentScanFile("");
  };

  const memoryTypes: SidebarItemConfig[] = [
    {
      id: "files",
      label: "Files",
      icon: FileText,
      count: filesCount,
      path: "/files",
    },
    { id: "notes", label: "Notes", icon: StickyNote, disabled: true },
    { id: "voice", label: "Voice Memos", icon: Mic, disabled: true },
    {
      id: "images",
      label: "Images",
      icon: ImageIcon,
      count: imagesCount,
      path: "/images",
    },
  ];

  const requestDesktopAccess = async () => {
    if (!window.electronAPI) {
      alert("Electron environment not detected.");
      return;
    }
    setOpen(false);
    setFileLoading(true);
    setScanProgress(0);
    setScanDone(false);
    try {
      const result = await window.electronAPI.files.getDesktopFiles();

      if (!result || result.canceled) {
        setScanProgress(null);
        setCurrentScanFile("");
        return;
      }

      setScanProgress(100);
      setScanDone(true);
      refreshFilesCount();
    } catch (error) {
      console.error("Sync Error:", error);
      setScanProgress(null);
      setCurrentScanFile("");
    } finally {
      setFileLoading(false);
    }
  };

  const handleRedirect = (path: string) => {
    router.push(path);
  };

  return (
    <aside
      className={cn(
        "flex h-screen flex-col border-r border-white/5 bg-[#0a0c10] text-zinc-400 transition-[width] duration-300 ease-in-out relative select-none will-change-[width]",
        isCollapsed ? "w-16" : "w-64",
      )}
    >
      {/* Header / Brand */}
      <div
        className={cn(
          "flex items-center h-20 px-3 transition-all duration-300",
          isCollapsed ? "justify-center px-0" : "justify-between",
        )}
      >
        <div className="group/brand flex items-center gap-3 min-w-0">
          <button
            onClick={() => isCollapsed && setIsCollapsed(false)}
            className={cn(
              "relative w-10 h-10 flex items-center justify-center bg-cyan-400/20 rounded-lg shrink-0 transition-colors",
              isCollapsed && "cursor-pointer hover:bg-cyan-400/30",
            )}
          >
            <Brain
              className={cn(
                "w-5 h-5 text-cyan-400 transition-all duration-200",
                isCollapsed &&
                  "group-hover/brand:opacity-0 group-hover/brand:scale-75",
              )}
            />
            {isCollapsed && (
              <PanelLeft
                size={18}
                className="absolute text-cyan-300 opacity-0 group-hover/brand:opacity-100 transition-all duration-200"
              />
            )}
          </button>

          {!isCollapsed && (
            <div className="truncate">
              <h1 className="text-sm font-bold tracking-[0.2em] text-white uppercase truncate">
                Brain OS
              </h1>
              <p className="text-[9px] font-mono text-zinc-600 uppercase">
                v2.4.0
              </p>
            </div>
          )}
        </div>

        {!isCollapsed && (
          <button
            onClick={() => setIsCollapsed(true)}
            className="p-2 rounded-lg text-zinc-500 hover:text-zinc-200 hover:bg-white/5 transition-colors shrink-0"
            title="Collapse Sidebar"
          >
            <PanelLeftClose size={18} />
          </button>
        )}
      </div>

      {/* New Query Button */}
      <div className="pb-6 px-3 flex justify-center">
        <button
          onClick={handleNewQuery}
          title={isCollapsed ? "New Query" : undefined}
          className={cn(
            "flex items-center justify-center gap-2 rounded-xl border border-cyan-500/30 bg-cyan-950/20 text-sm font-medium text-cyan-400 transition-all duration-200 hover:bg-cyan-950/40 active:scale-95",
            isCollapsed ? "w-10 h-10 p-0" : "w-full py-2.5 px-3",
          )}
        >
          <Plus size={16} strokeWidth={2.5} className="shrink-0" />
          {!isCollapsed && <span className="truncate">New Query</span>}
        </button>
      </div>

      {/* Navigation */}
      <div className="flex-1 overflow-y-auto px-3 space-y-6 scrollbar-hide">
        <div>
          {!isCollapsed && (
            <p className="mb-3 px-3 text-[10px] font-bold uppercase tracking-[0.15em] text-zinc-600 truncate">
              Views
            </p>
          )}
          <div className="space-y-1">
            {/* Parent Accordion Chat Item */}
            <div>
              <button
                onClick={() => {
                  if (isCollapsed) setIsCollapsed(false);
                  setIsChatExpanded((prev) => !prev);
                  if (!isNewQueryMode) handleNewQuery();
                }}
                title={isCollapsed ? "Chat" : undefined}
                className={cn(
                  "flex w-full items-center rounded-lg py-2 text-sm font-medium transition-colors group",
                  isCollapsed ? "justify-center px-0" : "justify-between px-3",
                  isNewQueryMode && !currentChatId
                    ? "bg-cyan-500/10 text-cyan-400 border border-cyan-500/10"
                    : "text-zinc-500 hover:bg-white/5 hover:text-zinc-200",
                )}
              >
                <div className="flex items-center gap-3 shrink-0">
                  <MessageSquare
                    size={18}
                    className={cn(
                      "shrink-0",
                      isNewQueryMode && !currentChatId
                        ? "text-cyan-400"
                        : "text-zinc-600 group-hover:text-zinc-400",
                    )}
                  />
                  {!isCollapsed && <span>Chat</span>}
                </div>

                {!isCollapsed && recentChats.length > 0 && (
                  <div
                    onClick={(e) => {
                      e.stopPropagation();
                      setIsChatExpanded((prev) => !prev);
                    }}
                    className="p-0.5 hover:bg-white/10 rounded transition-colors"
                  >
                    {isChatExpanded ? (
                      <ChevronDown size={14} className="text-zinc-600" />
                    ) : (
                      <ChevronRight size={14} className="text-zinc-600" />
                    )}
                  </div>
                )}
              </button>

              {/* Smooth Jitter-Free Accordion Container */}
              <div
                className={cn(
                  "grid transition-[grid-template-rows,opacity] duration-300 ease-in-out",
                  isChatExpanded && !isCollapsed
                    ? "grid-rows-[1fr] opacity-100 mt-1"
                    : "grid-rows-[0fr] opacity-0 pointer-events-none",
                )}
              >
                <div className="overflow-hidden">
                  <div className="ml-4 pl-2 border-l border-white/5 space-y-0.5">
                    {recentChats.map((chat) => {
                      const isSelected = currentChatId === chat.id;
                      if (editing?.id === chat.id) return (
                        <form key={chat.id} onSubmit={async e => {
                          e.preventDefault();
                          const result = await window.electronAPI.chats.rename(chat.id, editing.title.trim());
                          if (!result.success) { setRenameError(result.error || "Could not rename chat."); return; }
                          setEditing(null);
                          await queryClient.invalidateQueries({ queryKey: ["recent-chats"] });
                        }} className="p-1 text-xs">
                          <input autoFocus aria-label="Chat title" required maxLength={100} value={editing.title}
                            onChange={e => setEditing({ id: chat.id, title: e.target.value })}
                            onKeyDown={e => { if (e.key === "Escape") setEditing(null); }}
                            className="w-full rounded border border-cyan-500/40 bg-zinc-900 p-1 text-white" />
                          <button className="mr-3 text-cyan-300" disabled={!editing.title.trim()}>Save</button>
                          <button type="button" onClick={() => setEditing(null)}>Cancel</button>
                          {renameError && <p role="alert">{renameError}</p>}
                        </form>
                      );
                      return (
                        <div className="flex items-center" key={chat.id}>
                        <button
                          onClick={() => handleRedirect(`/chat/${chat.id}`)}
                          className={cn(
                            "flex min-w-0 flex-1 items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-xs font-normal transition-all group/item",
                            isSelected
                              ? "bg-cyan-500/15 text-cyan-300 font-medium"
                              : "text-zinc-500 hover:bg-white/5 hover:text-zinc-300",
                          )}
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <MessageCircle
                              size={13}
                              className={cn(
                                "shrink-0",
                                isSelected
                                  ? "text-cyan-400"
                                  : "text-zinc-600 group-hover/item:text-zinc-400",
                              )}
                            />
                            <span className="truncate">{chat.title}</span>
                          </div>
                          <span className="text-[9px] font-mono shrink-0 opacity-40 group-hover/item:opacity-80">
                            {chat.timestamp}
                          </span>
                        </button>
                        <button className="p-1 text-zinc-500 hover:text-cyan-300" title="Rename chat"
                          aria-label={"Rename " + chat.title} onClick={() => { setRenameError(""); setEditing(chat); }}>
                          <Pencil size={12} />
                        </button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            </div>

            {/* Timeline */}
            <SidebarItem
              icon={Calendar}
              label="Timeline"
              isActive={activeTab === "timeline"}
              isCollapsed={isCollapsed}
              onClick={() => handleRedirect("/timeline")}
            />
          </div>
        </div>

        <div>
          {!isCollapsed && (
            <p className="mb-3 px-3 text-[10px] font-bold uppercase tracking-[0.15em] text-zinc-600 truncate">
              Memory Types
            </p>
          )}
          <div className="space-y-1">
            {memoryTypes.map((item) => (
              <SidebarItem
                key={item.id}
                icon={item.icon}
                label={item.label}
                count={item.count}
                isActive={activeTab === item.id}
                disabled={item.disabled}
                isCollapsed={isCollapsed}
                onClick={() => {
                  if (item.path) handleRedirect(item.path);
                }}
              />
            ))}
          </div>
        </div>
      </div>

      {/* Footer */}
      <div className="mt-auto border-t border-white/5 p-3 space-y-4">
        {(fileLoading || scanDone) && scanProgress !== null && !isCollapsed && (
          <div className="flex items-center justify-between bg-white/5 p-3 rounded-lg border border-white/10">
            <div className="flex flex-col gap-1 w-full mr-3 min-w-0">
              <div className="flex justify-between items-center text-xs text-zinc-400">
                <span className="truncate pr-2" title={currentScanFile}>
                  {scanDone
                    ? "Complete"
                    : currentScanFile
                      ? currentScanFile.split(/[/\\]/).pop()
                      : "Scanning..."}
                </span>
                <span className="shrink-0">{scanProgress}%</span>
              </div>
              <div className="w-full bg-zinc-800 h-1.5 rounded-full overflow-hidden">
                <div
                  className="bg-cyan-400 h-full transition-all duration-300"
                  style={{ width: `${scanProgress}%` }}
                />
              </div>
            </div>
            {scanDone ? (
              <button
                onClick={handleDone}
                className="text-xs text-cyan-400 hover:text-cyan-300 transition-colors px-2 py-1 rounded hover:bg-cyan-400/10"
              >
                Done
              </button>
            ) : (
              <button
                onClick={handleCancelScan}
                className="text-xs text-zinc-500 hover:text-red-400 transition-colors px-2 py-1 rounded hover:bg-white/5"
              >
                Cancel
              </button>
            )}
          </div>
        )}

        <Dialog
          open={open}
          onOpenChange={(val) => {
            if (fileLoading) return;
            if (val) {
              setScanDone(false);
              setScanProgress(null);
            }
            setOpen(val);
          }}
        >
          <DialogTrigger asChild>
            <button
              disabled={fileLoading}
              title={isCollapsed ? "Import Data" : undefined}
              className={cn(
                "flex w-full items-center rounded-lg py-2 text-xs font-medium transition-colors",
                isCollapsed ? "justify-center px-0" : "px-3 gap-3",
                fileLoading
                  ? "text-zinc-600 bg-white/5 cursor-not-allowed"
                  : "text-zinc-500 hover:bg-white/5 hover:text-zinc-200",
              )}
            >
              <Download size={16} className="shrink-0" />
              {!isCollapsed && (
                <span className="truncate">
                  {fileLoading ? "Processing..." : "Import Data"}
                </span>
              )}
            </button>
          </DialogTrigger>
          <DialogContent className="border-white/10 bg-zinc-950 text-white">
            <DialogHeader>
              <DialogTitle>Allow Desktop Access</DialogTitle>
              <DialogDescription className="text-zinc-400">
                Sync your local files with the Brain OS neural engine.
              </DialogDescription>
            </DialogHeader>
            <DialogFooter className="gap-2">
              <Button
                variant="ghost"
                onClick={() => setOpen(false)}
                className="text-zinc-400 hover:bg-zinc-900"
              >
                Cancel
              </Button>
              <Button
                onClick={requestDesktopAccess}
                className="bg-cyan-400 text-black hover:bg-cyan-500"
              >
                Allow Access
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </div>
    </aside>
  );
};

// Sub-component for Sidebar Items
const SidebarItem = ({
  icon: Icon,
  label,
  count,
  isActive,
  onClick,
  disabled = false,
  isCollapsed = false,
}: SidebarItemProps) => (
  <button
    onClick={onClick}
    disabled={disabled}
    title={isCollapsed ? label : undefined}
    className={cn(
      "flex w-full items-center rounded-lg py-2 text-sm font-medium transition-colors group",
      isCollapsed ? "justify-center px-0" : "justify-between px-3",
      isActive
        ? "bg-cyan-500/10 text-cyan-400 border border-cyan-500/10"
        : disabled
          ? "text-zinc-700 cursor-not-allowed"
          : "text-zinc-500 hover:bg-white/5 hover:text-zinc-200",
    )}
  >
    <div className="flex items-center gap-3 shrink-0">
      <Icon
        size={18}
        className={cn(
          "shrink-0",
          isActive
            ? "text-cyan-400"
            : disabled
              ? "text-zinc-800"
              : "text-zinc-600 group-hover:text-zinc-400",
        )}
      />
      {!isCollapsed && <span className="truncate">{label}</span>}
    </div>

    {!isCollapsed && typeof count === "number" && (
      <span className="text-[10px] font-mono opacity-40 tabular-nums">
        {count}
      </span>
    )}
  </button>
);

type SidebarItemProps = {
  icon: React.ElementType;
  label: string;
  count?: number;
  isActive: boolean;
  onClick: () => void;
  disabled?: boolean;
  isCollapsed?: boolean;
};

type SidebarItemConfig = {
  id: string;
  label: string;
  icon: React.ElementType;
  path?: string;
  count?: number;
  disabled?: boolean;
};

export default Sidebar;
