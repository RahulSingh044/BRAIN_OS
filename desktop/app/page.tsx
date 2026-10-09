"use client";

import { useEffect, useState } from "react";
import { redirect, useRouter } from "next/navigation";

export default function HomeClient() {
  const router = useRouter();
  const [loading, setLoading] = useState(true);
  const [user, setUser] = useState<any>(null);

  useEffect(() => {
    let cancelled = false;

    const checkUser = async () => {
      try {
        const getUser = window.electronAPI?.user?.get;
        if (!getUser) {
          router.replace("/login");
          return;
        }

        const { user, error } = await getUser();
        if (cancelled) return;

        if (error || !user) {
          router.replace("/login");
          return;
        }

        setUser(user);
        setLoading(false);
      } catch (error) {
        console.error("Unable to check the current user:", error);
        if (!cancelled) router.replace("/login");
      }
    };

    checkUser();

    return () => {
      cancelled = true;
    };
  }, [router]);

  if (loading) {
    return (
      <div className="flex h-screen items-center justify-center bg-[#0a0c10] text-zinc-400">
        <div className="flex items-center gap-3">
          <div className="w-2.5 h-2.5 rounded-full bg-cyan-400 animate-ping" />
          <span className="text-xs font-mono tracking-widest uppercase text-zinc-500">Initializing Brain OS...</span>
        </div>
      </div>
    );
  }

  redirect("/home");
}
