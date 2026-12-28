"use client";
import Link from "next/link";
import { Bell, Search, Settings } from "lucide-react";

const Navbar = () => {
  return (
    <header className="flex justify-between items-center px-8 py-4 bg-[#0a0c10]/50 backdrop-blur-md border-b border-white/5">
      <div className="relative w-full max-w-md">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-600" size={16} />
        <input
          className="w-full bg-white/5 border border-white/5 rounded-lg py-2 pl-10 pr-4 text-sm focus:outline-none focus:border-cyan-500/30 transition-all text-white"
          placeholder="Search across consciousness..."
        />
      </div>

      <div className="flex items-center gap-6">
        <div className="relative cursor-pointer group">
          <Bell size={20} className="text-gray-400 group-hover:text-white transition-colors" />
          <div className="absolute -top-0.5 -right-0.5 w-2 h-2 bg-red-500 rounded-full border border-[#0a0c10]" />
        </div>
        <Link href="/models" className="text-sm text-gray-400 hover:text-white">Task models</Link>
        <Link href="/providers" title="AI providers" className="flex items-center gap-2 text-sm text-gray-400 hover:text-white">
          <Settings size={18} /> AI providers
        </Link>
      </div>
    </header>
  );
};

export default Navbar;