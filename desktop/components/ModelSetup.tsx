"use client";

import Link from "next/link";
import { useState } from "react";
import { Brain, Check, RotateCcw, Sparkles } from "lucide-react";
import type { Assignments, ModelChoice, ProviderState } from "@/types/providers";

type Props = {
  state: ProviderState;
  firstLaunch: boolean;
  busy: boolean;
  error: string;
  notice: string;
  onSave: (choices: Assignments, background: Record<string, boolean>) => Promise<boolean>;
  onSkip: () => void;
  onBack: () => void;
};

function same(a: ModelChoice | null | undefined, b: ModelChoice | null | undefined) {
  return a?.connectionId === b?.connectionId && a?.model === b?.model;
}

function initialChoices(state: ProviderState, reset = false): Assignments {
  return Object.fromEntries(state.tasks.map(({ id, choices }) => {
    const saved = state.assignments[id];
    if (reset || saved === undefined) return [id, choices[0] ?? null];
    // Preserve an intentional empty choice. Never silently replace a retired model.
    return [id, choices.find(c => same(c, saved)) ?? null];
  }));
}

const button = "rounded-lg px-3 py-2 text-sm font-medium hover:bg-white/10 disabled:opacity-50";
const select = "w-full min-w-0 rounded-lg border border-white/15 bg-[#11181f] p-2 text-sm text-zinc-100 focus:border-cyan-300 focus:outline-none";

export default function ModelSetup({ state, firstLaunch, busy, error, notice, onSave, onSkip, onBack }: Props) {
  const [draft, setDraft] = useState(() => initialChoices(state));
  const groups = [...new Set(state.tasks.map(t => t.group))];
  const count = Object.values(draft).filter(Boolean).length;
  const [background, setBackground] = useState(state.background);
  const changed = state.tasks.some(t => !same(draft[t.id], state.assignments[t.id]) ||
    Boolean(background[t.id] && draft[t.id]) !== Boolean(state.background[t.id]));
  const providerName = (id: string) => state.providers.find(p => p.id === id)?.name;
  const hasOptions = state.tasks.some(t => t.choices.length);

  return (
    <main className="min-h-screen bg-[radial-gradient(ellipse_at_top,#102128,transparent_60%)] px-5 pt-10 text-zinc-100">
      <div className="mx-auto max-w-4xl">
        <header className="mb-7 flex items-center gap-2 text-lg font-semibold">
          <Brain className="text-cyan-300" /> BrainOS
          {firstLaunch ? <span className="ml-auto text-sm text-zinc-400">2 of 2 · Models</span> :
            <Link href="/providers" className="ml-auto text-sm text-cyan-300">AI providers →</Link>}
        </header>
        <h1 className="text-3xl font-semibold tracking-tight">Task models</h1>
        <p className="mt-2 max-w-2xl text-sm leading-6 text-zinc-300">
          Choose a connection and model for each task. BrainOS recommends the first eligible pair
          in its priority list. Your provider may restrict access to some models.
        </p>
        <p className="mt-3 text-sm text-amber-200">
          Saving activates the Chat model and any background tasks you enable.
          These send data to your providers and may incur charges. Chat can send matching local content to the selected provider.
        </p>
        <fieldset disabled={busy} className="min-w-0">
          <div className="mt-7 flex flex-wrap items-center justify-between gap-2">
            <span className="flex items-center gap-2 text-sm text-zinc-300">
              <Sparkles size={16} className="text-cyan-300" /> {count} of {state.tasks.length} tasks assigned
            </span>
            <button className={button + " flex items-center gap-2 text-cyan-300"} disabled={!hasOptions}
              onClick={() => setDraft(initialChoices(state, true))}>
              <RotateCcw size={14} /> Use recommended models
            </button>
          </div>
          {!hasOptions && <p className="mt-3 rounded-lg border border-white/10 p-4 text-sm">
            Add a connection in AI providers to unlock eligible models.
          </p>}
          {groups.map(group => (
            <section key={group} className="mt-7">
              <h2 className="mb-3 text-xs font-semibold uppercase tracking-widest text-zinc-400">{group}</h2>
              <div className="divide-y divide-white/10 rounded-2xl border border-white/10 bg-white/[.025]">
                {state.tasks.filter(t => t.group === group).map(task => {
                  const { choices, id } = task;
                  const current = draft[id];
                  const best = choices[0];
                  const connections = [...new Set(choices.map(c => c.connectionId))].map(
                    key => state.connections.find(c => c.id === key)!);
                  const update = (value: ModelChoice | null) => {
                    setDraft(prev => ({ ...prev, [id]: value }));
                    if (!value) setBackground(prev => ({ ...prev, [id]: false }));
                  };
                  const retired = state.assignments[id] && !choices.some(c => same(c, state.assignments[id]));
                  return (
                    <div key={id} className="grid gap-4 p-5 md:grid-cols-[1fr_1.35fr] md:items-center">
                      <div>
                        <h3 className="font-medium">{task.name}</h3>
                        <p className="mt-1 text-sm leading-5 text-zinc-400">{task.description}</p>
                        {task.backgroundLabel && best &&
                          <label className="mt-2 flex gap-2 text-xs text-zinc-300">
                            <input type="checkbox" disabled={!current} checked={Boolean(current && background[id])}
                              onChange={e => setBackground({ ...background, [id]: e.target.checked })} />
                            {task.backgroundLabel}
                          </label>}
                        {retired && <p className="text-sm text-amber-300">Saved model unavailable. Review this task.</p>}
                      </div>
                      {!best ? <p className="text-sm text-zinc-400">
                        {state.connections.some(c => task.providers.includes(c.provider))
                          ? "Your saved connections have no eligible model for this task. Check model access and retest the key in AI providers."
                          : `Add a connection from ${task.providers.map(providerName).join(" or ")} in AI providers.`}
                      </p> : <div className="min-w-0 space-y-2">
                        <div className="grid gap-2">
                          <select className={select} aria-label={task.name + " connection"} title="Provider connection"
                            value={current?.connectionId ?? ""}
                            onChange={e => update(choices.find(c => c.connectionId === e.target.value) ?? null)}>
                            <option value="">Unassigned</option>
                            {connections.map(c => <option key={c.id} value={c.id}>{providerName(c.provider)} · {c.name}</option>)}
                          </select>
                          <select className={select} aria-label={task.name + " model"} disabled={!current}
                            value={current?.model ?? ""} title={current?.model}
                            onChange={e => update(choices.find(c => c.connectionId === current?.connectionId && c.model === e.target.value) ?? null)}>
                            {!current && <option value="">Select connection</option>}
                            {choices.filter(c => c.connectionId === current?.connectionId).map(c =>
                              <option key={c.model} value={c.model}>{c.model}</option>)}
                          </select>
                        </div>
                        <button type="button" className="flex max-w-full items-center gap-1 text-left text-xs text-cyan-300 enabled:hover:underline"
                          disabled={same(current, best)} onClick={() => update(best)}>
                          {same(current, best) && <Check className="shrink-0" size={14} />}
                          <span className="break-all">Recommended · {connections[0].name} · {best.model}</span>
                        </button>
                      </div>}
                    </div>
                  );
                })}
              </div>
            </section>
          ))}
          <p className="my-6 text-xs text-zinc-400">Background processing is optional. Uncheck a task to pause future requests without losing its model preference.</p>
          <footer className="sticky bottom-0 border-t border-white/10 bg-[#0a0c10]/95 py-4 backdrop-blur">
            {error && <p role="alert" className="mb-2 text-sm text-rose-300">{error}</p>}
            <div className="flex flex-wrap items-center gap-2">
              {firstLaunch ? <button className={button} onClick={onBack}>Back to providers</button> :
                <Link className={button} href="/home">Back to home</Link>}
              <span className="ml-auto text-xs text-zinc-400" role="status">
                {changed ? "Unsaved choices" : notice}
              </span>
              {firstLaunch && <button className={button} onClick={onSkip}>Skip for now</button>}
              <button className={button + " bg-cyan-300 text-zinc-950 hover:bg-cyan-200"}
                disabled={!hasOptions || (!changed && !firstLaunch && state.active)}
                onClick={() => onSave(draft, background)}>
                {firstLaunch ? "Save and continue" : "Save changes"}
              </button>
            </div>
          </footer>
        </fieldset>
      </div>
    </main>
  );
}
