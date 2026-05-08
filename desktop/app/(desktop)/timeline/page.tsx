"use client";

import React from "react";
import {
    FileText,
    Mic,
    BarChart3,
    PencilLine,
    Clock,
    MoreHorizontal
} from "lucide-react";
import { cn } from "@/lib/utils";

interface TimelineItem {
    id: string;
    title: string;
    time: string;
    timestamp: string;
    description: string;
    icon: React.ReactNode;
    iconBg: string;
    type?: "pdf" | "doc" | string;
    footer?: string;
    isActive?: boolean;
    previews?: string[];
}

interface TimelineGroup {
    label: string;
    items: TimelineItem[];
}

const timelineGroups: TimelineGroup[] = [
    {
        label: "TODAY",
        items: [
            {
                id: "1",
                title: "Project Alpha Proposal",
                time: "2 hours ago",
                timestamp: "10:42 AM",
                description: "Synthesized strategy for the autonomous node deployment. Key metrics include 40% reduction in latency and improved neural throughput.",
                type: "pdf",
                icon: <FileText className="w-5 h-5 text-cyan-400" />,
                iconBg: "bg-cyan-500/10",
                footer: "Modified by Assistant-4",
                isActive: true,
            },
            {
                id: "2",
                title: "Morning Reflection",
                time: "5 hours ago",
                timestamp: "08:15 AM",
                description: "Audio transcription: Thoughts on the scalability of the current knowledge graph and potential bottlenecks in the inference engine.",
                icon: <Mic className="w-5 h-5 text-emerald-400" />,
                iconBg: "bg-emerald-500/10",
            },
        ],
    },
    {
        label: "YESTERDAY",
        items: [
            {
                id: "3",
                title: "Market Research Insights",
                time: "Yesterday",
                timestamp: "04:30 PM",
                description: "Detailed analysis of competitor neural architectures and their adoption rates in the APAC region.",
                icon: <BarChart3 className="w-5 h-5 text-blue-400" />,
                iconBg: "bg-blue-500/10",
                previews: ["/chart-thumb.png", "/map-thumb.png"],
            },
        ],
    },
    {
        label: "THIS WEEK",
        items: [
            {
                id: "4",
                title: "Architecture Brainstorming",
                time: "Oct 24",
                timestamp: "11:20 AM",
                description: "Initial notes on implementing the \"Silent Intelligence\" protocol across multi-user environments without compromising privacy.",
                icon: <PencilLine className="w-5 h-5 text-teal-400" />,
                iconBg: "bg-teal-500/10",
            },
        ],
    },
];

export default function TimelinePage() {
    return (
        <div className="flex-1 flex flex-col overflow-y-scroll bg-[#0a0c10] text-zinc-400 p-10 font-sans selection:bg-cyan-500/30">
            <div className="max-w-6xl mx-auto space-y-16 mb-20">
                {timelineGroups.map((group) => (
                    <section key={group.label} className="space-y-8">
                        <h3 className="text-[10px] tracking-[0.4em] font-bold text-zinc-700 uppercase ml-4">
                            {group.label}
                        </h3>

                        <div className="space-y-4">
                            {group.items.map((item) => (
                                <div key={item.id} className="relative pl-12 group/item">
                                    <div className="absolute left-4 top-0 bottom-0 w-[1px] bg-white/5 group-last/item:bottom-1/2" />
                                    <div className={cn(
                                        "absolute left-[13px] top-7 w-2 h-2 rounded-full border transition-all duration-500 z-10",
                                        item.isActive
                                            ? "bg-cyan-400 border-cyan-400 shadow-[0_0_12px_#22d3ee]"
                                            : "bg-transparent border-zinc-800"
                                    )} />

                                    <div className={cn(
                                        "rounded-[24px] border transition-all duration-300 p-7 backdrop-blur-sm",
                                        item.isActive
                                            ? "bg-white/[0.03] border-white/10 shadow-2xl"
                                            : "bg-[#0a0a0a]/40 border-white/5 hover:border-white/10 hover:bg-white/[0.01]"
                                    )}>
                                        <div className="flex items-start justify-between mb-5">
                                            <div className="flex items-center gap-4">
                                                <div className={cn("p-2.5 rounded-xl flex items-center justify-center", item.iconBg)}>
                                                    {item.icon}
                                                </div>
                                                <div>
                                                    <h4 className="text-zinc-100 font-semibold text-lg tracking-tight">
                                                        {item.title}
                                                    </h4>
                                                    <div className="flex items-center gap-2 mt-1">
                                                        <span className="text-[11px] text-zinc-500 font-medium">
                                                            {item.time}
                                                        </span>
                                                        <span className="text-zinc-700">•</span>
                                                        <div className="flex items-center gap-1 text-[11px] text-zinc-600 font-mono italic">
                                                            <Clock size={10} />
                                                            {item.timestamp}
                                                        </div>
                                                    </div>
                                                </div>
                                            </div>

                                            {item.type === "pdf" && (
                                                <div className="text-[9px] font-bold bg-white/5 border border-white/10 px-2 py-0.5 rounded text-zinc-500 tracking-tighter uppercase">
                                                    PDF
                                                </div>
                                            )}
                                        </div>

                                        <p className="text-[14px] leading-relaxed text-zinc-400 font-light max-w-3xl">
                                            {item.description}
                                        </p>

                                        {/* Optional Previews Rendering */}
                                        {item.previews && item.previews.length > 0 && (
                                            <div className="flex gap-3 mt-5">
                                                {item.previews.map((_, idx) => (
                                                    <div key={idx} className="w-32 h-20 rounded-xl bg-zinc-900/50 border border-white/5 overflow-hidden group/thumb relative">
                                                        <div className="absolute inset-0 bg-gradient-to-tr from-cyan-900/10 to-transparent opacity-50" />
                                                        <div className="w-full h-full flex items-end p-2 opacity-30">
                                                            <div className="flex gap-1 items-end w-full">
                                                                <div className="w-1/4 h-1/2 bg-cyan-400/20 rounded-t-sm" />
                                                                <div className="w-1/4 h-3/4 bg-cyan-400/40 rounded-t-sm" />
                                                                <div className="w-1/4 h-1/3 bg-cyan-400/20 rounded-t-sm" />
                                                                <div className="w-1/4 h-full bg-cyan-400/50 rounded-t-sm" />
                                                            </div>
                                                        </div>
                                                    </div>
                                                ))}
                                            </div>
                                        )}

                                        {/* Optional Footer Rendering */}
                                        {item.footer && (
                                            <div className="mt-8 pt-6 border-t border-white/5 flex items-center justify-between">
                                                <div className="flex items-center gap-3">
                                                    <div className="flex -space-x-2">
                                                        <div className="w-7 h-7 rounded-full bg-cyan-950 border-2 border-[#0a0a0a] flex items-center justify-center text-[8px] text-cyan-400 font-bold">OS</div>
                                                        <div className="w-7 h-7 rounded-full bg-zinc-900 border-2 border-[#0a0a0a] flex items-center justify-center text-[8px] text-zinc-400 font-bold">AI</div>
                                                    </div>
                                                    <span className="text-[11px] text-zinc-600 font-medium italic">
                                                        {item.footer}
                                                    </span>
                                                </div>
                                                <button className="text-zinc-700 hover:text-zinc-400 transition-colors">
                                                    <MoreHorizontal size={18} />
                                                </button>
                                            </div>
                                        )}
                                    </div>
                                </div>
                            ))}
                        </div>
                    </section>
                ))}
            </div>
        </div>
    );
}