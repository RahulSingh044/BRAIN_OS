"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { ArrowRight, KeyRound, WalletCards, X } from "lucide-react";
import { useEffect, useState } from "react";
import type { ProviderKeyIssue } from "@/types/providers";

const issueId = (issue: ProviderKeyIssue) => `${issue.connectionId}:${issue.kind}`;

export default function ProviderKeyAlert() {
  const pathname = usePathname();
  const spotlight = pathname === "/spotlight";
  const [issues, setIssues] = useState<ProviderKeyIssue[]>([]);
  const [dismissed, setDismissed] = useState<string[]>([]);

  useEffect(() => {
    const api = window.electronAPI?.providers;
    if (!api || spotlight) return;
    let active = true;
    let receivedUpdate = false;
    function update(next: ProviderKeyIssue[]) {
      setIssues(next);
      setDismissed(previous => previous.filter(id => next.some(issue => issueId(issue) === id)));
    }
    const unsubscribe = api.onKeyIssues(next => {
      receivedUpdate = true;
      update(next);
    });
    void api.state().then(result => {
      if (active && !receivedUpdate && "data" in result) update(result.data.keyIssues);
    }).catch(() => {});
    return () => {
      active = false;
      unsubscribe();
    };
  }, [spotlight]);

  const issue = issues.find(item => !dismissed.includes(issueId(item)));
  if (spotlight || !issue) return null;
  const billing = issue.kind === "insufficient_credits";
  const Icon = billing ? WalletCards : KeyRound;

  return (
    <aside role="status" className="fixed inset-x-4 bottom-4 z-50 ml-auto max-w-sm rounded-2xl border border-amber-300/25 bg-[#171612] p-4 text-zinc-100 shadow-xl sm:bottom-6 sm:right-6">
      <div className="flex items-start gap-3">
        <div className="shrink-0 rounded-xl bg-amber-300/10 p-2.5 text-amber-200">
          <Icon aria-hidden="true" size={18} />
        </div>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold">{billing ? "Provider credits needed" : "API key needs attention"}</p>
          <p className="mt-1 break-words text-sm leading-5 text-zinc-300">
            {issue.providerName} {billing ? "blocked an AI request for" : "rejected the key for"}{" "}
            <strong className="text-zinc-100">{issue.name}</strong>.{" "}
            {billing
              ? "Check the provider’s credit balance or spending limit to restore AI tasks using this connection."
              : "Test it or replace it to restore AI tasks using this connection."}
          </p>
          {pathname !== "/providers" &&
            <Link href="/providers" className="mt-3 inline-flex items-center gap-1.5 text-sm font-medium text-amber-200 hover:underline">
              Open AI providers <ArrowRight aria-hidden="true" size={14} />
            </Link>}
        </div>
        <button type="button" aria-label="Dismiss provider alert"
          onClick={() => setDismissed(previous => [...previous, issueId(issue)])}
          className="rounded-md p-1 text-zinc-400 hover:bg-white/10 hover:text-white">
          <X size={16} />
        </button>
      </div>
    </aside>
  );
}
