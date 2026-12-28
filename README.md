<div align="center">

# BrainOS

### Your laptop already knows what you did today. BrainOS just remembers it.

</div>

BrainOS is a personal memory engine that watches how you work — files, terminal, browser, apps — and turns it into a searchable memory you can talk to. BrainOS stores its index and chat history locally. Optional AI features send data directly to Groq or OpenRouter using your API keys. [Read the privacy guide](docs/privacy.md) before enabling them.

```
"What was I working on yesterday at 3pm?"
"Find the file I had notes about ornithopters in."
"I deleted a JWT auth file last week — what was in it?"
"What do I know about pgvector?"
"Show me everything I worked on this week."
```


## Run the desktop app

From the desktop directory, run `npm ci` and then `npm start`. Electron and Next.js start together. On first launch, [add a provider](docs/providers.md) or skip setup for local search.

## How it works

The Electron main process manages encrypted connections, background capture and local SQLite storage. The renderer lets you [select models](docs/models.md) for each task. Prompts live in [desktop/lib/ai/prompts](desktop/lib/ai/prompts). The [inference module](desktop/lib/ai/inference.js) sends requests using the saved connection for the task.

## What it actually watches

The rule: capture *behaviour and metadata*, keep raw content local and minimal, never send it anywhere without opt-in.

| Source | What's captured | How |
|---|---|---|
| **Files** | Create/modify/delete, with noise directories excluded | `@parcel/watcher` — native OS file events, handles renames correctly |
| **Terminal** | Command, exit code, cwd, timestamp | Shell hooks append to a log file the agent tails — survives the agent being offline |
| **Browser** | Focus time, selections, copies, clicks, scroll depth, a *typed* content extract per page type | MV3 extension, sent once per tab-leave, `localhost`-only |
| **Apps** | Focused app + window title, polled every 2s | `active-win` |

Deleted files are soft-deleted, not purged — they stay searchable forever. Browser capture deliberately *doesn't* grab `document.body.innerText`; that was tried and dropped, it's mostly nav chrome and ad noise that just confuses the model.


## Sessions, not timestamps

BrainOS doesn't chop your day into clock slots — it detects real work sessions. A session closes after 5 minutes of silence or a git-root change, and reopens the moment you're back. Long sessions get chunked into 15-minute windows for fine-grained recall, while the session as a whole gets a rolled-up summary for the big picture.

Once sessions exist, BrainOS links them: same project, same topic, chained in time, shared files — so asking about one thing can surface everything connected to it.

## Finding files by what's *in* them

Ask "find my ornithopter notes" and there's no filename, no date, maybe no matching word on the page. BrainOS handles this with a three-layer index per file:

1. **Structure** — path, inode, size, timestamps
2. **Fingerprint** — an optional AI summary and optional embedding
3. **Chunks** — a handful of the file's *best* passages, picked by a language-aware splitter (functions for code, headings for Markdown, statements for SQL) and scored on density, keyword signal, and position — optionally embedded together in one request

An adaptive debouncer keeps autosave from wrecking performance: a 10-minute editing session that would trigger 300 re-index calls collapses into **one**. And when a file changes significantly, the *old* version gets snapshotted before it's overwritten — so a file that got refactored away, or deleted entirely, is still searchable in its previous form.


## Answering a query

1. Chat plans a search. Without a Chat model, local rules choose the search terms.
2. BrainOS searches indexed files, activity and memory. Optional OpenRouter embeddings support semantic matching.
3. The same Chat model receives relevant evidence to answer the question. You can override the model per conversation.
4. If enabled, Working memory updates the current chat and Memory classification identifies facts and events to remember.

See the [user guide](docs/README.md) for setup, everyday use and troubleshooting.
