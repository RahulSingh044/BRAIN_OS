"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import ModelSetup from "./ModelSetup";
import { useRouter } from "next/navigation";
import { ArrowRight, ArrowUpRight, Bot, Brain, Check, LoaderCircle, LockKeyhole, Plus, Route, Sparkles, Zap } from "lucide-react";
import type { Connection, ProviderAPI, ProviderState } from "@/types/providers";

const button = "rounded-lg px-3 py-2 text-sm font-medium transition hover:bg-white/10 disabled:opacity-50";
const primary = button + " bg-cyan-300 text-zinc-950 hover:bg-cyan-200 flex items-center justify-center gap-2";
const field = "mt-2 w-full rounded-lg border border-white/15 bg-black/30 px-3 py-2.5 text-white placeholder:text-zinc-600 focus:border-cyan-300 focus:outline-none";
const providerIcons = {
  groq: { icon: Zap, color: "bg-orange-400/10 text-orange-300" },
  openrouter: { icon: Route, color: "bg-violet-400/10 text-violet-300" },
  gemini: { icon: Sparkles, color: "bg-blue-400/10 text-blue-300" },
  openai: { icon: Bot, color: "bg-emerald-400/10 text-emerald-300" },
};

export default function ProviderSetup({ firstLaunch = false, models = false }: { firstLaunch?: boolean; models?: boolean }) {
  const router = useRouter();
  const [showModels, setShowModels] = useState(models);
  const [state, setState] = useState<ProviderState>();
  const [editor, setEditor] = useState<{ provider: string; previous?: Connection }>();
  const [removing, setRemoving] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    let active = true;
    async function load() {
      const api = window.electronAPI?.providers;
      if (!api) {
        if (firstLaunch) router.replace("/home");
        else setError("Open the BrainOS desktop app to manage providers.");
        return;
      }
      const result = await api.state();
      if (!active) return;
      if ("error" in result) setError(result.error);
      else if (firstLaunch && result.data.completed &&
               (result.data.modelsReviewed || !result.data.connections.length)) router.replace("/home");
      else {
        if (firstLaunch && result.data.completed) setShowModels(true);
        setState(result.data);
      }
    }
    load().catch(() => { if (active) setError("Could not load provider settings."); });
    return () => { active = false; };
  }, [firstLaunch, router]);

  async function run(action: (api: ProviderAPI) => ReturnType<ProviderAPI["state"]>, message = "") {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const result = await action(window.electronAPI.providers);
      if ("error" in result) {
        setError(result.error);
        return false;
      }
      setState(result.data);
      setNotice(message);
      return true;
    } catch {
      setError("Could not reach the desktop app. Retry in a moment.");
      return false;
    } finally {
      setBusy(false);
    }
  }

  function edit(provider?: string, previous?: Connection) {
    setEditor(provider ? { provider, previous } : undefined);
    setRemoving(undefined);
    setError("");
    setNotice("");
  }

  const connections = state?.connections ?? [];
  const missingTasks = state?.tasks.filter(task => !task.choices.length) ?? [];
  const providersForAllGaps = state?.providers.filter(provider =>
    missingTasks.every(task => task.providers.includes(provider.id))) ?? [];
  const selected = state?.providers.find(p => p.id === editor?.provider);
  const providerName = (id: string) => state?.providers.find(p => p.id === id)?.name;
  const suggested = [selected?.name, ...Array.from({ length: connections.length }, (_, i) =>
    selected?.name + " " + (i + 2))].find(name =>
    !connections.some(c => c.name.toLowerCase() === name?.toLowerCase()));

  if (!state && !error) {
    return <main className="grid min-h-screen place-items-center">
      <LoaderCircle aria-label="Loading settings" className="animate-spin text-cyan-300" />
    </main>;
  }

  if (showModels && state) {
    return <ModelSetup state={state} firstLaunch={firstLaunch}
      busy={busy} error={error} notice={notice}
      onBack={() => { edit(); setShowModels(false); }}
      onSkip={async () => { if (await run(api => api.finish())) router.replace("/home"); }}
      onSave={async (choices, background) => {
        const saved = await run(api => api.saveModels(choices, background), "Model choices saved.");
        if (saved && firstLaunch) router.replace("/home");
        return saved;
      }} />;
  }

  return (
    <main className="min-h-screen bg-[radial-gradient(ellipse_at_top,#102128,transparent_60%)] px-5 py-12 text-zinc-100 sm:py-20">
      <div className="mx-auto max-w-2xl">
        <div className="mb-9 flex items-center gap-2 text-lg font-semibold tracking-tight">
          <Brain className="text-cyan-300" /> BrainOS
          {firstLaunch ? <span className="ml-auto text-sm text-zinc-400">1 of 2 · Providers</span> :
            !editor && <Link className="ml-auto text-sm text-cyan-300" href="/models">Task models →</Link>}
        </div>
        <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">
          {firstLaunch ? "Connect your AI providers" : "AI providers"}
        </h1>
        <p className="mt-3 text-sm leading-6 text-zinc-400">
          Add one or more API keys. You can save multiple connections per provider.
          {firstLaunch && " You can also do this later from AI providers."}
        </p>

        {state && <fieldset disabled={busy} className="mt-7 min-w-0 space-y-5 disabled:cursor-wait">
          {!state.secure && <p className="text-sm text-amber-300">
            Secure storage is unavailable. Unlock or set up your system keyring and restart BrainOS to save keys.
          </p>}
          {!editor && <div className="grid gap-3 sm:grid-cols-2">
            {state.providers.map(p => {
              const { icon: Icon, color } = providerIcons[p.id as keyof typeof providerIcons] ??
                { icon: Brain, color: "bg-white/10 text-zinc-300" };
              return (
                <button key={p.id} disabled={!state.secure} onClick={() => edit(p.id)}
                  className="group flex items-center gap-4 rounded-2xl border border-white/10 bg-white/[.035] p-5 text-left transition enabled:hover:border-cyan-300/50 enabled:hover:bg-cyan-300/5 disabled:opacity-50">
                  <span className={"rounded-xl p-3 " + color}>
                    <Icon aria-hidden="true" />
                  </span>
                  <span className="flex-1 font-semibold">{p.name}
                    <span className="mt-1 block text-xs font-normal text-zinc-400">Add connection</span>
                  </span>
                  <Plus size={18} className="text-zinc-400 group-hover:text-cyan-300" />
                </button>
              );
            })}
          </div>}

          {!editor && connections.length > 0 && <div role="status" className="rounded-xl border border-white/10 p-4 text-sm">
            {missingTasks.length === 0 ? <p className="text-emerald-300">
              Your connections cover all {state.tasks.length} AI tasks. You can choose models now.
            </p> : <>
              <p className="text-amber-200">No eligible model for {missingTasks.map(task => task.name).join(", ")}.</p>
              <p className="mt-1 text-zinc-400">
                You can continue with the tasks your connections cover.
                {providersForAllGaps.length > 0 &&
                  " For the remaining tasks, use a connection with supported models from " +
                  providersForAllGaps.map(provider => provider.name).join(" or ") + "."}
              </p>
            </>}
          </div>}

          {editor && selected && <form autoComplete="off" className="space-y-4 rounded-2xl border border-white/10 bg-white/[.03] p-6"
            onSubmit={async e => {
              e.preventDefault();
              const form = new FormData(e.currentTarget);
              const input = { id: editor.previous?.id, provider: selected.id,
                name: String(form.get("name")), key: String(form.get("key")) };
              if (await run(api => api.save(input), "Key verified and saved.")) setEditor(undefined);
            }}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-semibold">{editor.previous ? "Replace key" : "Add " + selected.name}</h2>
              <button type="button" className="flex items-center gap-1 text-sm text-cyan-300"
                onClick={() => run(api => api.openKeys(selected.id))}>
                Get API key for {selected.name} <ArrowUpRight size={15} />
              </button>
            </div>
            <label className="block text-sm text-zinc-300">Connection name
              <input autoFocus={!editor.previous} name="name" className={field} required maxLength={60}
                defaultValue={editor.previous?.name ?? suggested} placeholder="Personal" />
            </label>
            <label className="block text-sm text-zinc-300">API key
              <input autoFocus={!!editor.previous} type="password" name="key" required maxLength={1024}
                autoComplete="off" spellCheck={false} className={field} placeholder="Paste your API key" />
            </label>
            <p className="flex gap-2 text-xs leading-5 text-zinc-400">
              <LockKeyhole size={15} className="mt-0.5 shrink-0" />
              BrainOS verifies the key directly with {selected.name} and stores it encrypted on this device.
            </p>
            <div className="flex justify-end gap-2">
              <button type="button" className={button} onClick={() => edit()}>Cancel</button>
              <button className={primary} type="submit">Verify and save</button>
            </div>
          </form>}

          {!editor && connections.length > 0 && <section>
            <h2 className="mb-2 text-xs font-medium uppercase tracking-widest text-zinc-500">Saved connections</h2>
            <ul className="divide-y divide-white/10">
              {connections.map(c => <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
                <div className="min-w-0">
                  <p className="break-all font-medium">{c.name}</p>
                  <p className="text-xs text-zinc-400">{providerName(c.provider)}</p>
                </div>
                <div className="flex flex-wrap items-center text-zinc-300">
                  {removing === c.id ? <>
                    <span className="text-sm">Remove and clear {Object.values(state.assignments).filter(a => a?.connectionId === c.id).length} model assignments?</span>
                    <button className={button} onClick={() => setRemoving(undefined)}>Cancel</button>
                    <button className={button + " text-rose-300"} onClick={async () => {
                      if (await run(api => api.remove(c.id), "Connection removed.")) setRemoving(undefined);
                    }}>Confirm removal</button>
                  </> : <>
                    <button className={button} disabled={!state.secure}
                      onClick={() => run(api => api.test(c.id), c.name + " verified.")}>Test</button>
                    <button className={button} disabled={!state.secure} onClick={() => edit(c.provider, c)}>Replace key</button>
                    <button className={button + " text-rose-300"} onClick={() => { edit(); setRemoving(c.id); }}>Remove</button>
                  </>}
                </div>
              </li>)}
            </ul>
          </section>}
        </fieldset>}

        {error && <p role="alert" className="mt-4 text-sm text-rose-300">{error}</p>}
        {notice && <p role="status" className="mt-4 flex items-center gap-2 text-sm text-emerald-300"><Check size={16} />{notice}</p>}
        {busy && <LoaderCircle aria-label="Loading" className="mt-4 animate-spin text-cyan-300" size={18} />}
        {!editor && (state || error) && <footer className="mt-7 flex flex-wrap items-center justify-between gap-5 border-t border-white/10 pt-5">
          <p className="max-w-sm text-xs leading-5 text-zinc-400">
            After connecting, choose models and enable the tasks you want to run automatically.
          </p>
          <button className={primary} disabled={busy} onClick={async () => {
            if (firstLaunch && connections.length) {
              edit();
              setShowModels(true);
              window.scrollTo(0, 0);
            } else if (!state || !firstLaunch || await run(api => api.finish())) router.replace("/home");
          }}>
            {!firstLaunch ? "Back to home" : connections.length ? "Choose models" : "Skip for now"} <ArrowRight size={16} />
          </button>
        </footer>}
      </div>
    </main>
  );
}
