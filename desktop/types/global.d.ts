
export { }

type FileScanResult = {
  canceled: boolean
  root?: string
  scanned?: number
  failed?: number
}


type session = {
  dominant_app: string,
  dominant_dir: string,
  duration_ms: number,
  embedding: string,
  ended_at: string,
  id: string,
  importance: number,
  started_at: number,
  status: string,
  summary: string,
  title: string,
}

type TimelineItem = {
  id: string
  title: string
  time: string
  timestamp: string
  description: string
  iconKey: "coding" | "browsing" | "writing" | "mixed" | string
  iconBg: string
  type?: "pdf" | "doc" | string
  footer?: string
  isActive?: boolean
  previews?: string[]
}

type TimelineGroup = {
  label: string
  items: TimelineItem[]
}

export type AppSearchResponse = {
  id: string;
  name: string;
  icon: string;
  exec: string;
  category: string | null;
  lastUsed: string | null;
  useCount: number;
};

type RecentChat = { id: string; title: string; created_at: string };
type Chat = RecentChat & {
  modelChoice: import("./providers").ModelChoice | null;
  messages: { id: string; role: string; content: string; created_at: string }[];
};

declare global {
  interface Window {
    electronAPI: {
      search: {
        query(query: string, chatId: string, brief: boolean, choice: import("./providers").ModelChoice | null): Promise<import("../lib/useSearch").PipelineResponse>;
        newChat(): Promise<unknown>;
      }
      providers: import("./providers").ProviderAPI
      app: {
        showMainWindow: () => Promise<{ success: boolean; error?: string }>
      }

      // =========================
      // FILE SYSTEM
      // =========================
      files: {
        getDesktopFiles: () => Promise<FileScanResult | null>

        open: (
          filePath: string
        ) => Promise<{ success: boolean; error?: string }>

        cancelScan: () => Promise<{ success: boolean; error?: string }>
        onScanProgress: (callback: (data: { progress: number; scanned: number; total: number; currentFile?: string }) => void) => any
        removeScanProgress: (handler?: any) => void

        getAllNodes: () => Promise<{ success: boolean, nodes?: any[], error?: string }>
        getNodeDetails: (nodeId: string) => Promise<{ success: boolean, details?: any, error?: string }>
        getFilesCount: () => Promise<{ success: boolean, count?: number, error?: string }>
        getImages: () => Promise<{ success: boolean, images?: any[], error?: string }>
        getImagesCount: () => Promise<{ success: boolean, count?: number, error?: string }>
      }

      // =========================
      // Watcher / File System Events
      // =========================
      watcher: {
        start: (folderPath: string) => Promise<{ success: boolean; error?: string }>
        stop: () => Promise<{ success: boolean; error?: string }>
        getStatus: () => Promise<{ success: boolean; error?: string }>
        getLogs: () => Promise<{ success: boolean; error?: string }>
        clearLogs: () => Promise<{ success: boolean; error?: string }>
        enableAudit: () => Promise<{ success: boolean; error?: string }>
        onFileEvent: (cb: (data: any) => void) => void
      }

      // =========================
      // Session
      // =========================
      sessions: {
        memoryTimeline: () => Promise<{ success: boolean, data: TimelineGroup[] | null, error?: string }>
      }

      // =========================
      // spotlight
      // =========================
      spotlight: {
        searchApps: (query: string) => Promise<AppSearchResponse[]>
        executeApp: (app: any) => Promise<{ success: boolean; error?: string }>
        onReset: (cb: () => void) => any
        offReset: (handler?: any) => void
      }

      // =========================
      // chats
      // =========================
      chats: {
        rename: (chatId: string, title: string) => Promise<{ success: boolean; error?: string }>
        newChat: (title?: string) => Promise<{ success: boolean; chatUUID?: string; error?: string }>
        createWithFirstMessage: (content: string) => Promise<{ success: boolean; chatUUID?: string; messageId?: string; error?: string }>
        saveMessage: (chatId: string, role: "user" | "assistant", content: string) => Promise<{ success: boolean; messageId?: string; error?: string }>
        getRecentChats: () => Promise<{ success: boolean; chats?: RecentChat[]; error?: string }>
        getAllChats: (cursor?: string, limit?: number) => Promise<{ success: boolean; chats?: RecentChat[]; error?: string }>
        getChatById: (chatId: string) => Promise<{ success: boolean; chat?: Chat; error?: string }>
      }
    }
  }
}
