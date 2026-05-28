import { backendRequest } from "../BackendRequest.js";

// ---------------------------------------------------------------------------
// Full schema context sent to the planner LLM so it knows exactly what
// columns and tables are queryable. Kept minimal-prose so it doesn't bloat
// the prompt — tables + columns only.
// ---------------------------------------------------------------------------
const SCHEMA_CONTEXT = `
TABLES AND COLUMNS (SQLite):

fs_nodes          — one row per file
  id, path, name, extension, node_type, parent_path,
  size_bytes, created_ts, modified_ts, last_accessed_ts,
  index_status, indexed_at, chunk_count,
  is_deleted (0|1), deleted_ts, failed_reason, recorded_at

fs_metadata       — LLM summary + 384-dim embedding per file
  id, node_id, summary, embedding, updated_at

fs_chunks         — content chunks per file (≤500 chars each)
  id, node_id, chunk_index, chunk_text, char_offset,
  importance_score, selection_reason, embedding, created_at

fs_node_history   — snapshot of a file before a significant change
  id, node_id, prev_summary, prev_embedding, structural_fingerprint,
  change_magnitude, session_uuid, change_trigger, captured_at

sessions          — recorded work sessions
  id, started_at, ended_at, duration_ms,
  session_type ('coding'|'browsing'|'writing'|'mixed'),
  dominant_app, dominant_dir, title, summary, embedding,
  importance, status, prev_session_id

terminal_events   — shell commands captured during sessions
  id, command, exit_code, cwd, timestamp_ms, recorded_at, user_id

browser_events    — browser tab visits captured during sessions
  id, title, url, description, text, duration,
  selected, timestamp_ms, recorded_at

FTS VIRTUAL TABLES:
  fs_nodes_fts    — indexes: path, name, extension, summary
  fs_content_fts  — indexes: path, name, chunk_text
`.trim();

// ---------------------------------------------------------------------------
// System prompt for the planner LLM.
// It must return ONLY valid JSON — no prose, no markdown fences.
// ---------------------------------------------------------------------------
const PLANNER_SYSTEM_PROMPT = `
You are a query planner for a personal OS memory search engine.
Your job is to analyse the user's natural-language query and output a
structured retrieval plan as a single JSON object.

You have access to the following database schema:
${SCHEMA_CONTEXT}

OUTPUT FORMAT — return ONLY this JSON object, nothing else:
{
  "intent": "<find_file|recall_activity|topic_search|summarise_file>",
  "strategy": "<keyword|semantic|hybrid|activity_log|structural>",
  "time_range": null | { "from_ms": <epoch ms>, "to_ms": <epoch ms>, "label": "<human label>" },
  "keywords": ["<term>", ...],
  "semantic_query": "<rewritten query optimised for embedding similarity>",
  "filters": {
    "extension": null | "<.ts|.py|.pdf|...>",
    "dir": null | "<directory fragment>",
    "session_type": null | "<coding|browsing|writing|mixed>",
    "app": null | "<app name fragment>",
    "include_deleted": false
  },
  "confidence_hint": "<high|medium|low>"
}

RULES:
- intent: 'recall_activity' when user asks what they were doing, worked on,
  or any time-based question. 'find_file' when they want a specific file.
  'topic_search' for general concept searches. 'summarise_file' when they
  want the contents of a known file explained.
- strategy: 'activity_log' when intent=recall_activity OR time_range is set.
  'structural' when a clear filename/path/extension is in the query.
  'keyword' for technical terms with exact spellings. 'semantic' for vague
  concepts. 'hybrid' for everything else.
- keywords: expand synonyms yourself. E.g. "auth" → ["auth","login","jwt",
  "oauth","token"]. Max 15 terms.
- semantic_query: rewrite to be concrete and noun-heavy, drop stop words.
- time_range: resolve relative expressions against NOW = ${new Date().toISOString()}.
  'yesterday' → previous calendar day in ms. 'last week' → Mon–Sun of
  previous week. 'this morning' → today 00:00–12:00. Use epoch ms (integers).
  Return null if no time signal.
- confidence_hint: 'high' if the query is specific and unambiguous,
  'medium' if partially clear, 'low' if vague or very short.
- Return ONLY the JSON. No explanation, no markdown, no code fences.
`.trim();

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Calls the LLM via backendRequest and returns a validated retrieval plan.
 * Falls back to a locally-derived plan if the LLM call fails.
 *
 * @param {string} query  Raw user query
 * @returns {Promise<RetrievalPlan>}
 */
export async function planQuery(query) {
    const normalized = String(query || "").trim();
    if (!normalized) return fallbackPlan(normalized, "empty query");

    try {
        const res = await backendRequest("/file-system/plan", "POST", {
            system: PLANNER_SYSTEM_PROMPT,
            message: normalized,
        });

        if (!res.ok) return fallbackPlan(normalized, `backend ${res.status}`);

        const raw = await res.json();

        // backendRequest returns the LLM text in raw.answer or raw.text
        const text = raw.answer ?? raw.text ?? "";
        const plan = parsePlannerResponse(text);
        if (!plan) return fallbackPlan(normalized, "parse failed");

        console.log("Raw planner output:", plan);
        return validatePlan(plan, normalized);
    } catch (err) {
        return fallbackPlan(normalized, err.message);
    }
}

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

/**
 * Strip any accidental markdown fences and parse the JSON.
 * Returns null on failure.
 */
function parsePlannerResponse(text) {
    try {
        const cleaned = String(text || "")
            .replace(/^```(?:json)?\s*/i, "")
            .replace(/\s*```$/i, "")
            .trim();
        return JSON.parse(cleaned);
    } catch {
        return null;
    }
}

/**
 * Ensure every required field is present and typed correctly.
 * Fills in safe defaults for anything missing.
 */
function validatePlan(raw, query) {
    const VALID_INTENTS = new Set(["find_file", "recall_activity", "topic_search", "summarise_file"]);
    const VALID_STRATEGIES = new Set(["keyword", "semantic", "hybrid", "activity_log", "structural"]);
    const VALID_CONFIDENCE = new Set(["high", "medium", "low"]);

    const intent = VALID_INTENTS.has(raw.intent) ? raw.intent : "topic_search";
    const strategy = VALID_STRATEGIES.has(raw.strategy) ? raw.strategy : "hybrid";
    const confidence_hint = VALID_CONFIDENCE.has(raw.confidence_hint) ? raw.confidence_hint : "medium";

    const time_range = validateTimeRange(raw.time_range);

    // If planner said activity_log intent but didn't set strategy, force it.
    const resolvedStrategy =
        (intent === "recall_activity" || time_range) && strategy !== "activity_log"
            ? "activity_log"
            : strategy;

    const keywords = Array.isArray(raw.keywords)
        ? raw.keywords.filter((k) => typeof k === "string" && k.length > 0).slice(0, 15)
        : [];

    const filters = {
        extension: raw.filters?.extension ?? null,
        dir: raw.filters?.dir ?? null,
        session_type: raw.filters?.session_type ?? null,
        app: raw.filters?.app ?? null,
        include_deleted: Boolean(raw.filters?.include_deleted ?? false),
    };

    return {
        original: query,
        intent,
        strategy: resolvedStrategy,
        time_range,
        keywords,
        semantic_query: String(raw.semantic_query || query).slice(0, 300),
        filters,
        confidence_hint,
        // Meta — useful for debugging
        _source: "llm",
    };
}

function validateTimeRange(raw) {
    if (!raw || typeof raw !== "object") return null;
    const from_ms = Number(raw.from_ms);
    const to_ms = Number(raw.to_ms);
    if (!Number.isFinite(from_ms) || !Number.isFinite(to_ms)) return null;
    if (from_ms > to_ms) return null;
    return {
        from_ms,
        to_ms,
        label: String(raw.label || "time range"),
    };
}

/**
 * Local fallback plan — no LLM call, derived from the raw query text.
 * Intentionally simple: just tokenise and set strategy=hybrid.
 * The executor handles low-confidence plans with a fallback pass.
 */
export function fallbackPlan(query, reason = "unknown") {
    const lower = String(query || "").toLowerCase();

    const hasTimeSignal = /\b(today|yesterday|last\s+week|this\s+week|morning|evening|ago|monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/.test(lower);

    const keywords = lower
        .replace(/[^\w.+#/-]+/g, " ")
        .split(/\s+/)
        .filter((t) => t.length > 2)
        .slice(0, 10);

    return {
        original: query,
        intent: hasTimeSignal ? "recall_activity" : "topic_search",
        strategy: hasTimeSignal ? "activity_log" : "hybrid",
        time_range: null,
        keywords,
        semantic_query: query,
        filters: {
            extension: null,
            dir: null,
            session_type: null,
            app: null,
            include_deleted: false,
        },
        confidence_hint: "low",
        _source: "fallback",
        _fallback_reason: reason,
    };
}

/**
 * @typedef {Object} RetrievalPlan
 * @property {string} original
 * @property {'find_file'|'recall_activity'|'topic_search'|'summarise_file'} intent
 * @property {'keyword'|'semantic'|'hybrid'|'activity_log'|'structural'} strategy
 * @property {{ from_ms: number, to_ms: number, label: string } | null} time_range
 * @property {string[]} keywords
 * @property {string} semantic_query
 * @property {{ extension: string|null, dir: string|null, session_type: string|null, app: string|null, include_deleted: boolean }} filters
 * @property {'high'|'medium'|'low'} confidence_hint
 * @property {string} _source
 */
