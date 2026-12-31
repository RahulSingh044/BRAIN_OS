import { planPrompt } from "../ai/prompts/chat.js";

// The first planner response can also name the chat without another model call.
export async function planQuery(query, chat, firstTurn = false) {
    const normalized = String(query || "").trim();
    if (!normalized || !chat) return fallbackPlan(normalized, "local planning");
    try {
        const { json } = await chat(planPrompt(normalized, firstTurn));
        const plan = validatePlan(json, normalized);
        if (firstTurn && typeof json.chat_title === "string" && json.chat_title.trim() && json.chat_title.length <= 60) {
            const title = json.chat_title.trim();
            // English queries can arrive with Hindi output from multilingual models.
            // Keep the local first-message title in that case instead of replacing it.
            const queryHasDevanagari = /[\u0900-\u097f]/u.test(normalized);
            const titleHasDevanagari = /[\u0900-\u097f]/u.test(title);
            if (queryHasDevanagari || !titleHasDevanagari) plan.chatTitle = title;
        }
        return plan;
    } catch (err) {
        return fallbackPlan(normalized, err.message);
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
