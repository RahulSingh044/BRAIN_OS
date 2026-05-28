import path from "path";
import { backendRequest } from "../BackendRequest.js";

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------
const RRF_K = 60;
const VECTOR_TIMEOUT_MS = 2500;
const HYDRATE_TOP_K = 8;
const CHUNKS_PER_FILE = 3;
const FALLBACK_SCORE_THRESHOLD = 0.35;

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Run retrieval, fusion, confidence assessment, and hydration for a plan.
 * Returns hydrated candidates ready for the answer generator.
 *
 * @param {import('./planner.js').RetrievalPlan} plan
 * @param {import('better-sqlite3').Database} db
 * @returns {Promise<ExecutorResult>}
 */
export async function execute(plan, db) {
    // First pass
    const primary = await runStrategies(plan, db);
    let fused = fuseResults(primary);
    let confidence = assessConfidence(fused);

    // Fallback pass — only when confidence is medium/low AND planner wasn't certain
    if (
        plan.confidence_hint !== "high" &&
        (confidence.level === "low" ||
            (confidence.level === "medium" && fused[0]?.fused_score < FALLBACK_SCORE_THRESHOLD))
    ) {
        const fallbackPlan = buildFallbackPlan(plan);
        const secondary = await runStrategies(fallbackPlan, db);
        const secondaryFused = fuseResults([...primary, ...secondary]);
        const secondaryConfidence = assessConfidence(secondaryFused);

        if (secondaryConfidence.score >= confidence.score) {
            fused = secondaryFused;
            confidence = secondaryConfidence;
        }
    }

    const candidates = hydrate(db, fused.slice(0, HYDRATE_TOP_K), plan);

    console.log("Executor output:", { candidates, confidence, plan });

    return {
        candidates,
        confidence,
        plan,
    };
}

// ---------------------------------------------------------------------------
// Strategy dispatcher
// ---------------------------------------------------------------------------

async function runStrategies(plan, db) {
    const jobs = [];

    switch (plan.strategy) {
        case "keyword":
            jobs.push(Promise.resolve({ name: "keyword", results: keywordSearch(db, plan) }));
            break;

        case "semantic":
            jobs.push(
                withTimeout(
                    semanticSearch(db, plan.semantic_query),
                    VECTOR_TIMEOUT_MS,
                    { name: "semantic", results: [], timedOut: true }
                )
            );
            break;

        case "structural":
            jobs.push(Promise.resolve({ name: "structural", results: structuralSearch(db, plan) }));
            break;

        case "activity_log":
            jobs.push(Promise.resolve({ name: "activity_log", results: activitySearch(db, plan) }));
            // Also run keyword on file history if we have keywords
            if (plan.keywords.length > 0) {
                jobs.push(Promise.resolve({ name: "keyword", results: keywordSearch(db, plan) }));
            }
            break;

        case "hybrid":
        default:
            // Structural always runs — it's fast and pure SQL
            jobs.push(Promise.resolve({ name: "structural", results: structuralSearch(db, plan) }));
            // Keyword if we have terms
            if (plan.keywords.length > 0) {
                jobs.push(Promise.resolve({ name: "keyword", results: keywordSearch(db, plan) }));
            }
            // Semantic in parallel with timeout
            jobs.push(
                withTimeout(
                    semanticSearch(db, plan.semantic_query),
                    VECTOR_TIMEOUT_MS,
                    { name: "semantic", results: [], timedOut: true }
                )
            );
            break;
    }

    const settled = await Promise.allSettled(jobs);
    return settled
        .filter((s) => s.status === "fulfilled")
        .map((s) => s.value);
}

// ---------------------------------------------------------------------------
// Strategy implementations
// ---------------------------------------------------------------------------

/**
 * Structural — direct SQL on fs_nodes path/name/extension/dir.
 */
function structuralSearch(db, plan) {
    const clauses = [];
    const params = {};
    const { filters } = plan;

    // Filename fragments from keywords (planner already extracted these)
    plan.keywords.slice(0, 4).forEach((kw, i) => {
        clauses.push(`(n.name LIKE @kw${i} OR n.path LIKE @kw${i})`);
        params[`kw${i}`] = `%${kw}%`;
    });

    if (filters.extension) {
        clauses.push(`n.extension = @ext`);
        params.ext = filters.extension.startsWith(".") ? filters.extension : `.${filters.extension}`;
    }

    if (filters.dir) {
        clauses.push(`n.path LIKE @dir`);
        params.dir = `%${filters.dir}%`;
    }

    if (clauses.length === 0) return [];

    const deletedClause = filters.include_deleted ? "" : "AND n.is_deleted = 0";

    return db.prepare(`
        SELECT n.id AS node_id, n.path, n.name, n.extension, n.parent_path,
               n.size_bytes, n.modified_ts, n.last_accessed_ts,
               n.is_deleted, n.deleted_ts,
               m.summary,
               0.75 AS score, 'structural' AS source
        FROM fs_nodes n
        LEFT JOIN fs_metadata m ON m.node_id = n.id
        WHERE (${clauses.join(" OR ")}) ${deletedClause}
        ORDER BY n.is_deleted ASC, n.last_accessed_ts DESC, n.modified_ts DESC
        LIMIT 25
    `).all(params);
}

/**
 * Keyword — FTS5 on fs_nodes_fts and fs_content_fts.
 */
function keywordSearch(db, plan) {
    const match = buildFtsQuery(plan.keywords);
    if (!match) return [];

    const { filters } = plan;
    // For FTS, we can't easily use parameterised extension/dir filters inline,
    // so we post-filter the results below.
    try {
        const nodeRows = db.prepare(`
            SELECT f.node_id, n.path, n.name, n.extension, n.parent_path,
                   n.modified_ts, n.last_accessed_ts, n.is_deleted, n.deleted_ts,
                   m.summary,
                   bm25(fs_nodes_fts) AS raw_rank,
                   snippet(fs_nodes_fts, 4, '<<', '>>', '...', 16) AS passage,
                   'keyword_node' AS source
            FROM fs_nodes_fts f
            JOIN fs_nodes n ON n.id = f.node_id
            LEFT JOIN fs_metadata m ON m.node_id = n.id
            WHERE fs_nodes_fts MATCH @match
            ORDER BY raw_rank
            LIMIT 25
        `).all({ match });

        const chunkRows = db.prepare(`
            SELECT f.node_id, n.path, n.name, n.extension, n.parent_path,
                   n.modified_ts, n.last_accessed_ts, n.is_deleted, n.deleted_ts,
                   m.summary,
                   bm25(fs_content_fts) AS raw_rank,
                   snippet(fs_content_fts, 4, '<<', '>>', '...', 20) AS passage,
                   'keyword_chunk' AS source
            FROM fs_content_fts f
            JOIN fs_nodes n ON n.id = f.node_id
            LEFT JOIN fs_metadata m ON m.node_id = n.id
            WHERE fs_content_fts MATCH @match
            ORDER BY raw_rank
            LIMIT 25
        `).all({ match });

        return [...nodeRows, ...chunkRows]
            .filter((row) => filters.include_deleted || !row.is_deleted)
            .filter((row) => !filters.extension || row.extension === filters.extension)
            .filter((row) => !filters.dir || (row.path || "").includes(filters.dir))
            .map((row) => ({
                ...row,
                score: 1 / (1 + Math.abs(row.raw_rank || 0)),
            }));
    } catch {
        return [];
    }
}

/**
 * Semantic — embedding cosine search via sqlite-vec or JS fallback.
 */
async function semanticSearch(db, query) {
    let embedding;
    try {
        const res = await backendRequest("/file-system/embed", "POST", { text: query });
        if (!res.ok) return { name: "semantic", results: [] };
        const raw = await res.json();
        embedding = Array.isArray(raw[0]) ? raw[0] : raw;
    } catch {
        return { name: "semantic", results: [] };
    }

    const embeddingBlob = Buffer.from(new Float32Array(embedding).buffer);

    // Prefer sqlite-vec native cosine search (much faster on large corpora)
    if (db.vec_loaded) {
        try {
            const results = db.prepare(`
                SELECT n.id AS node_id, n.path, n.name, n.extension, n.parent_path,
                       n.size_bytes, n.modified_ts, n.last_accessed_ts,
                       n.is_deleted, n.deleted_ts, m.summary,
                       (1 - vec_distance_cosine(m.embedding, ?)) AS score,
                       'semantic' AS source
                FROM fs_metadata m
                JOIN fs_nodes n ON n.id = m.node_id
                WHERE m.embedding IS NOT NULL AND n.is_deleted = 0
                ORDER BY score DESC
                LIMIT 40
            `).all(embeddingBlob);
            if (results.length > 0) return { name: "semantic", results };
        } catch {
            // Fall through to JS cosine
        }
    }

    // JS fallback — load all embeddings and score in memory
    const rows = db.prepare(`
        SELECT n.id AS node_id, n.path, n.name, n.extension, n.parent_path,
               n.size_bytes, n.modified_ts, n.last_accessed_ts,
               n.is_deleted, n.deleted_ts, m.summary, m.embedding
        FROM fs_metadata m
        JOIN fs_nodes n ON n.id = m.node_id
        WHERE m.embedding IS NOT NULL AND n.is_deleted = 0
        LIMIT 50000
    `).all();

    const fileResults = rows
        .map((row) => ({
            ...row,
            score: cosineSimilarity(embedding, blobToFloatArray(row.embedding)),
            source: "semantic",
        }))
        .filter((row) => Number.isFinite(row.score))
        .sort((a, b) => b.score - a.score)
        .slice(0, 30);

    // If top file match is strong, skip chunk search
    if ((fileResults[0]?.score ?? 0) >= 0.5) {
        return { name: "semantic", results: fileResults };
    }

    // Chunk-level semantic search for top file candidates
    const ids = fileResults.slice(0, 20).map((r) => r.node_id);
    if (ids.length === 0) return { name: "semantic", results: fileResults };

    const placeholders = ids.map((_, i) => `@id${i}`).join(",");
    const params = Object.fromEntries(ids.map((id, i) => [`id${i}`, id]));

    const chunkRows = db.prepare(`
        SELECT n.id AS node_id, n.path, n.name, n.extension, n.parent_path,
               n.size_bytes, n.modified_ts, n.last_accessed_ts,
               n.is_deleted, n.deleted_ts, m.summary,
               c.chunk_text AS passage, c.importance_score, c.embedding
        FROM fs_chunks c
        JOIN fs_nodes n ON n.id = c.node_id
        LEFT JOIN fs_metadata m ON m.node_id = n.id
        WHERE c.embedding IS NOT NULL AND c.node_id IN (${placeholders})
    `).all(params);

    const chunkResults = chunkRows
        .map((row) => ({
            ...row,
            score: cosineSimilarity(embedding, blobToFloatArray(row.embedding)),
            source: "semantic_chunk",
        }))
        .filter((row) => Number.isFinite(row.score))
        .sort((a, b) => b.score - a.score)
        .slice(0, 25);

    return { name: "semantic", results: mergeByBestScore([...fileResults, ...chunkResults]) };
}

/**
 * Activity log — queries sessions, terminal_events, browser_events by time window.
 * Also cross-references fs_node_history to surface files changed during those sessions.
 */
function activitySearch(db, plan) {
    const { time_range, filters, keywords } = plan;
    const results = [];

    // --- Sessions in time window ---
    const sessionParams = {};
    let sessionWhere = "1=1";

    if (time_range) {
        sessionWhere += " AND s.started_at >= @from_ms AND s.started_at <= @to_ms";
        sessionParams.from_ms = time_range.from_ms;
        sessionParams.to_ms = time_range.to_ms;
    }
    if (filters.session_type) {
        sessionWhere += " AND s.session_type = @session_type";
        sessionParams.session_type = filters.session_type;
    }
    if (filters.app) {
        sessionWhere += " AND s.dominant_app LIKE @app";
        sessionParams.app = `%${filters.app}%`;
    }

    const sessions = db.prepare(`
        SELECT s.id AS session_id, s.title, s.summary, s.session_type,
               s.dominant_app, s.dominant_dir, s.started_at, s.ended_at, s.duration_ms
        FROM sessions s
        WHERE ${sessionWhere}
        ORDER BY s.started_at DESC
        LIMIT 20
    `).all(sessionParams);

    // --- Terminal events in time window ---
    const eventParams = {};
    let eventWhere = "1=1";
    if (time_range) {
        eventWhere += " AND timestamp_ms >= @from_ms AND timestamp_ms <= @to_ms";
        eventParams.from_ms = time_range.from_ms;
        eventParams.to_ms = time_range.to_ms;
    }
    // Filter by keywords in command text
    if (keywords.length > 0) {
        const kw = keywords.map((k) => `command LIKE '%${k.replace(/'/g, "''")}%'`).join(" OR ");
        eventWhere += ` AND (${kw})`;
    }
    const terminalEvents = db.prepare(`
        SELECT id, command, exit_code, cwd, timestamp_ms
        FROM terminal_events
        WHERE ${eventWhere}
        ORDER BY timestamp_ms DESC
        LIMIT 50
    `).all(eventParams);

    // --- Browser events in time window ---
    const browserParams = {};
    let browserWhere = "1=1";
    if (time_range) {
        browserWhere += " AND timestamp_ms >= @from_ms AND timestamp_ms <= @to_ms";
        browserParams.from_ms = time_range.from_ms;
        browserParams.to_ms = time_range.to_ms;
    }
    if (keywords.length > 0) {
        const kw = keywords
            .map((k) => `(title LIKE '%${k.replace(/'/g, "''")}%' OR url LIKE '%${k.replace(/'/g, "''")}%')`)
            .join(" OR ");
        browserWhere += ` AND (${kw})`;
    }
    const browserEvents = db.prepare(`
        SELECT id, title, url, duration, timestamp_ms
        FROM browser_events
        WHERE ${browserWhere}
        ORDER BY timestamp_ms DESC
        LIMIT 30
    `).all(browserParams);

    // --- Files changed during time window (via fs_node_history) ---
    let changedFiles = [];
    if (time_range) {
        changedFiles = db.prepare(`
            SELECT n.id AS node_id, n.path, n.name, n.extension, n.parent_path,
                   n.modified_ts, n.last_accessed_ts, n.is_deleted, n.deleted_ts,
                   m.summary,
                   h.change_trigger, h.change_magnitude, h.captured_at,
                   0.6 AS score, 'activity_file' AS source
            FROM fs_node_history h
            JOIN fs_nodes n ON n.id = h.node_id
            LEFT JOIN fs_metadata m ON m.node_id = n.id
            WHERE h.captured_at >= @from_ms AND h.captured_at <= @to_ms
            ORDER BY h.captured_at DESC
            LIMIT 30
        `).all({ from_ms: time_range.from_ms, to_ms: time_range.to_ms });
    }

    // Return a special activity bundle — executor treats this differently
    // (it's passed through as-is; hydration wraps it into the response shape)
    return {
        _type: "activity_bundle",
        sessions,
        terminalEvents,
        browserEvents,
        changedFiles,
    };
}

// ---------------------------------------------------------------------------
// Fusion
// ---------------------------------------------------------------------------

/**
 * Reciprocal Rank Fusion across all strategy result lists.
 * Activity bundles bypass fusion and are kept separately.
 */
function fuseResults(strategyOutputs) {
    const byNode = new Map();
    const activityBundles = [];

    for (const output of strategyOutputs) {
        const results = output.results || [];

        // Activity bundles are passed through, not fused
        if (results._type === "activity_bundle") {
            activityBundles.push(results);
            continue;
        }

        const list = Array.isArray(results) ? results : [];
        list.forEach((result, index) => {
            const nodeId = result.node_id;
            if (!nodeId) return;

            const existing = byNode.get(nodeId) || {
                node_id: nodeId,
                rrf: 0,
                pathCount: 0,
                best: result,
                sources: [],
            };

            existing.rrf += 1 / (RRF_K + index + 1);
            existing.pathCount += 1;
            existing.sources.push(output.name);
            if ((result.score ?? 0) > (existing.best.score ?? 0)) existing.best = result;
            byNode.set(nodeId, existing);
        });
    }

    const fused = [...byNode.values()]
        .map((item) => {
            const recency = normalizeRecency(item.best.last_accessed_ts || item.best.modified_ts);
            const deletedPenalty = item.best.is_deleted ? 0.85 : 1.0;
            const importance = item.best.importance_score ?? 0.5;
            return {
                ...item.best,
                fused_score: (item.rrf + recency * 0.003 + importance * 0.002) * deletedPenalty,
                matched_paths: [...new Set(item.sources)],
                _activityBundles: activityBundles,
            };
        })
        .sort((a, b) => b.fused_score - a.fused_score);

    // Attach bundles to the first result so they survive slicing downstream
    if (fused.length > 0 && activityBundles.length > 0) {
        fused[0]._activityBundles = activityBundles;
    }

    return fused;
}

// ---------------------------------------------------------------------------
// Confidence assessment
// ---------------------------------------------------------------------------

function assessConfidence(fused) {
    if (fused.length === 0) return { level: "low", score: 0 };

    const top = fused[0].fused_score;
    const second = fused[1]?.fused_score ?? 0;
    const gap = top - second;
    const topDirs = fused.slice(0, 5).map((r) => projectKey(r.path));
    const counts = countBy(topDirs);
    const dominantCount = Math.max(...Object.values(counts));
    const coherence = dominantCount / Math.min(fused.length, 5);
    const pathCount = fused[0].matched_paths?.length ?? 1;
    const score = top + gap + coherence * 0.01 + pathCount * 0.004;

    if ((pathCount > 1 && coherence >= 0.5) || (gap > 0.006 && coherence >= 0.6)) {
        return { level: "high", score };
    }
    if (top > 0.012 || coherence >= 0.4) return { level: "medium", score };
    return { level: "low", score };
}

// ---------------------------------------------------------------------------
// Hydration
// ---------------------------------------------------------------------------

/**
 * Pull full details for each fused candidate + top chunks.
 * Also extracts any activity bundle from the result set.
 */
function hydrate(db, fused, plan) {
    // Extract activity bundles from the results (attached to first item by fuseResults)
    const activityBundles = fused[0]?._activityBundles ?? [];

    const getChunks = db.prepare(`
        SELECT chunk_text, importance_score, selection_reason
        FROM fs_chunks
        WHERE node_id = ?
        ORDER BY importance_score DESC, chunk_index ASC
        LIMIT ${CHUNKS_PER_FILE}
    `);

    const files = fused.map((item) => {
        const chunks = item.passage
            ? [{ chunk_text: item.passage, importance_score: 1, selection_reason: "fts_snippet" }]
            : getChunks.all(item.node_id);

        return {
            node_id: item.node_id,
            path: item.path,
            name: item.name || path.basename(item.path || ""),
            extension: item.extension,
            modified_ts: item.modified_ts,
            last_accessed_ts: item.last_accessed_ts,
            size_bytes: item.size_bytes,
            is_deleted: Boolean(item.is_deleted),
            deleted_ts: item.deleted_ts,
            summary: item.summary || "",
            chunks: chunks.map((c) => c.chunk_text).filter(Boolean),
            fused_score: Number((item.fused_score || 0).toFixed(4)),
            matched_paths: item.matched_paths || [],
        };
    });

    // Flatten all activity bundles into clean typed lists
    const sessions = activityBundles.flatMap((b) => b.sessions || []);
    const terminalEvents = activityBundles.flatMap((b) => b.terminalEvents || []);
    const browserEvents = activityBundles.flatMap((b) => b.browserEvents || []);
    const changedFiles = activityBundles.flatMap((b) => b.changedFiles || []);

    return {
        files,
        sessions,
        terminalEvents,
        browserEvents,
        changedFiles,
    };
}

// ---------------------------------------------------------------------------
// Fallback plan — broadens the search when confidence is low
// ---------------------------------------------------------------------------

function buildFallbackPlan(plan) {
    return {
        ...plan,
        strategy: "hybrid",
        filters: {
            ...plan.filters,
            extension: null, // relax extension filter
            dir: null,       // relax dir filter
        },
        confidence_hint: "low",
        _source: "fallback_pass",
    };
}

// ---------------------------------------------------------------------------
// Utility functions (self-contained, no external deps)
// ---------------------------------------------------------------------------

function buildFtsQuery(keywords) {
    return keywords
        .map((k) => k.replace(/["*]/g, "").trim())
        .filter(Boolean)
        .map((k) => `"${k}"*`)
        .join(" OR ");
}

function blobToFloatArray(blob) {
    if (!blob) return new Float32Array(0);
    const buffer = Buffer.isBuffer(blob) ? blob : Buffer.from(blob);
    return new Float32Array(buffer.buffer, buffer.byteOffset, Math.floor(buffer.byteLength / 4));
}

function cosineSimilarity(a, b) {
    const length = Math.min(a.length, b.length);
    if (!length) return 0;
    let dot = 0, aNorm = 0, bNorm = 0;
    for (let i = 0; i < length; i++) {
        dot += a[i] * b[i];
        aNorm += a[i] * a[i];
        bNorm += b[i] * b[i];
    }
    if (!aNorm || !bNorm) return 0;
    return dot / (Math.sqrt(aNorm) * Math.sqrt(bNorm));
}

function normalizeRecency(timestamp) {
    if (!timestamp) return 0;
    const ageDays = Math.max(0, (Date.now() - Number(timestamp)) / 86400000);
    return 1 / (1 + ageDays);
}

function mergeByBestScore(results) {
    const map = new Map();
    for (const row of results) {
        const existing = map.get(row.node_id);
        if (!existing || row.score > existing.score) map.set(row.node_id, row);
    }
    return [...map.values()].sort((a, b) => b.score - a.score);
}

function projectKey(filePath) {
    const parts = String(filePath || "").split(/[\\/]+/).filter(Boolean);
    return parts.length >= 2 ? parts.slice(0, -1).pop() : parts[0] || "";
}

function countBy(values) {
    return values.reduce((acc, v) => { acc[v] = (acc[v] || 0) + 1; return acc; }, {});
}

function withTimeout(promise, ms, fallback) {
    return Promise.race([
        promise,
        new Promise((resolve) => setTimeout(() => resolve(fallback), ms)),
    ]);
}

/**
 * @typedef {Object} ExecutorResult
 * @property {{ files: HydratedFile[], sessions: object[], terminalEvents: object[], browserEvents: object[], changedFiles: object[] }} candidates
 * @property {{ level: 'high'|'medium'|'low', score: number }} confidence
 * @property {import('./planner.js').RetrievalPlan} plan
 */

/**
 * @typedef {Object} HydratedFile
 * @property {string} node_id
 * @property {string} path
 * @property {string} name
 * @property {string} extension
 * @property {number} modified_ts
 * @property {number} last_accessed_ts
 * @property {number} size_bytes
 * @property {boolean} is_deleted
 * @property {string} summary
 * @property {string[]} chunks
 * @property {number} fused_score
 * @property {string[]} matched_paths
 */
