/**
 * chunker.js — BrainOS File Chunking Engine
 *
 * Extracts the best N chunks from any text file using:
 *   1. Structural extraction  (language-aware: functions, headings, sections)
 *   2. Importance scoring     (lexical density + keyword weight + position bias)
 *   3. Coverage guarantee     (top + middle + bottom of file always represented)
 *   4. Hard caps              (max 10 chunks, max 500 chars each)
 *
 */

import fs   from "fs";
import path from "path";

// ─────────────────────────────────────────────────────────────
// Constants
// ─────────────────────────────────────────────────────────────

const MAX_CHUNKS        = 10;
const CHUNK_CHAR_LIMIT  = 500;
const MIN_CHUNK_CHARS   = 40;    // ignore whitespace-only or trivially small chunks
const WORDS_PER_CHUNK   = 80;    // target word count per natural chunk

// English stopwords — words that carry no importance signal
const STOPWORDS = new Set([
    "the","a","an","is","in","of","and","to","it","this","that","was","for",
    "on","are","as","with","his","they","at","be","from","or","one","had",
    "by","but","not","what","all","were","we","when","your","can","said",
    "there","use","each","which","she","do","how","their","if","will","up",
    "other","about","out","many","then","them","these","so","some","her",
    "would","make","like","him","into","time","has","look","two","more",
    "write","go","see","number","no","way","could","my","than","first",
    "been","call","who","its","now","find","long","down","day","did","get",
    "come","made","may","part","over","new","sound","take","only","little",
    "work","know","place","years","live","me","back","give","most","very",
]);

// ─────────────────────────────────────────────────────────────
// File-type profiles
//
// Each profile defines:
//   extensions  — which file extensions trigger this profile
//   structuralSplit(lines) → RawChunk[]
//     Splits the file into structural units (functions, headings, paragraphs…)
//     Returns array of { text, startLine, reason }
//   importantKeywords — domain-specific terms that boost score
// ─────────────────────────────────────────────────────────────

const PROFILES = [

    // ── Python ────────────────────────────────────────────────
    {
        extensions: [".py"],
        importantKeywords: [
            "def ","class ","import ","from ","return ","raise ","async ",
            "if __name__","@","lambda","yield","with ","except","TODO","FIXME",
        ],
        structuralSplit(lines) {
            return splitByIndentedBlocks(lines, [
                /^(async\s+)?def\s+\w+/,   // function
                /^class\s+\w+/,            // class
                /^#\s*={3,}/,              // section divider ===
                /^#\s*-{3,}/,              // section divider ---
                /^if\s+__name__/,          // main guard
            ]);
        },
    },

    // ── JavaScript / TypeScript ───────────────────────────────
    {
        extensions: [".js",".mjs",".cjs",".ts",".tsx",".jsx"],
        importantKeywords: [
            "function ","const ","let ","var ","class ","export ","import ",
            "return ","async ","await ","=>","interface ","type ","enum ",
            "TODO","FIXME","HACK","throws","@param","@returns",
        ],
        structuralSplit(lines) {
            return splitByBraceBlocks(lines, [
                /^export\s+(default\s+)?(async\s+)?function\s+\w+/,
                /^(export\s+)?(async\s+)?function\s+\w+/,
                /^(export\s+)?(default\s+)?class\s+\w+/,
                /^(export\s+)?(const|let|var)\s+\w+\s*=\s*(async\s+)?\(.*\)\s*=>/,
                /^(export\s+)?(const|let|var)\s+\w+\s*=\s*function/,
                /^\/\/\s*={3,}/,           // section divider
                /^\/\/\s*-{3,}/,
            ]);
        },
    },

    // ── Markdown ──────────────────────────────────────────────
    {
        extensions: [".md",".mdx",".markdown"],
        importantKeywords: [
            "##","###","**","```","- [ ]","- [x]","NOTE:","WARNING:",
            "TODO","IMPORTANT","tip","caution","danger",
        ],
        structuralSplit(lines) {
            return splitByHeadings(lines, /^#{1,6}\s+/);
        },
    },

    // ── reStructuredText ──────────────────────────────────────
    {
        extensions: [".rst"],
        importantKeywords: [".. code::",".. note::",".. warning::",".. function::"],
        structuralSplit(lines) {
            // RST headings are underlined with =, -, ~, ^, "
            return splitByRstHeadings(lines);
        },
    },

    // ── HTML / XML ────────────────────────────────────────────
    {
        extensions: [".html",".htm",".xml",".svg"],
        importantKeywords: [
            "<head","<body","<main","<section","<article","<nav","<header",
            "<footer","<script","<style","id=","class=","aria-",
        ],
        structuralSplit(lines) {
            return splitByTagBlocks(lines, [
                /^<(section|article|main|header|footer|nav|div|script|style)[\s>]/i,
                /^<h[1-6][\s>]/i,
            ]);
        },
    },

    // ── CSS / SCSS / LESS ─────────────────────────────────────
    {
        extensions: [".css",".scss",".less",".styl"],
        importantKeywords: [
            "@media","@keyframes","@mixin","@include","@import","@variables",
            ":root","!important","animation","transition","--",
        ],
        structuralSplit(lines) {
            return splitByBraceBlocks(lines, [
                /^@(media|keyframes|mixin|include|variables)/,
                /^[.#:\[][\w-]/,           // selector
                /^[a-zA-Z][\w-]+\s*\{/,   // element selector
            ]);
        },
    },

    // ── JSON ──────────────────────────────────────────────────
    {
        extensions: [".json",".jsonc"],
        importantKeywords: [
            '"name"','"version"','"description"','"main"','"scripts"',
            '"dependencies"','"devDependencies"','"config"','"type"',
        ],
        structuralSplit(lines) {
            // JSON: split on top-level keys
            return splitByJsonTopLevel(lines);
        },
    },

    // ── YAML ──────────────────────────────────────────────────
    {
        extensions: [".yaml",".yml"],
        importantKeywords: [
            "name:","version:","description:","env:","image:","script:",
            "steps:","jobs:","services:","depends_on:","command:",
        ],
        structuralSplit(lines) {
            // YAML: split on top-level keys (no indentation)
            return splitByYamlTopLevel(lines);
        },
    },

    // ── TOML ──────────────────────────────────────────────────
    {
        extensions: [".toml"],
        importantKeywords: ["[dependencies]","[dev-dependencies]","[profile","[package"],
        structuralSplit(lines) {
            return splitByTomlSections(lines);
        },
    },

    // ── Shell scripts ─────────────────────────────────────────
    {
        extensions: [".sh",".bash",".zsh",".fish",".ps1",".psm1"],
        importantKeywords: [
            "function ","if ","elif ","case ","for ","while ","do ","done",
            "export ","local ","source ","echo ","printf ","$(",
        ],
        structuralSplit(lines) {
            return splitByIndentedBlocks(lines, [
                /^function\s+\w+/,
                /^\w+\s*\(\s*\)\s*\{/,    // bash function: name() {
                /^#\s*={3,}/,
                /^#\s*-{3,}/,
            ]);
        },
    },

    // ── Go ────────────────────────────────────────────────────
    {
        extensions: [".go"],
        importantKeywords: [
            "func ","type ","interface ","struct ","import ","package ",
            "var ","const ","return ","defer ","go ","chan ","select ",
        ],
        structuralSplit(lines) {
            return splitByBraceBlocks(lines, [
                /^func\s+(\(\w+\s+\*?\w+\)\s+)?\w+/,  // func (receiver) Name
                /^type\s+\w+\s+(struct|interface)/,
            ]);
        },
    },

    // ── Rust ──────────────────────────────────────────────────
    {
        extensions: [".rs"],
        importantKeywords: [
            "fn ","pub ","impl ","struct ","enum ","trait ","use ","mod ",
            "let ","match ","async ","await ","unwrap","expect","Result","Option",
        ],
        structuralSplit(lines) {
            return splitByBraceBlocks(lines, [
                /^(pub\s+)?(async\s+)?fn\s+\w+/,
                /^(pub\s+)?impl(\s+\w+)?\s+\w+/,
                /^(pub\s+)?struct\s+\w+/,
                /^(pub\s+)?enum\s+\w+/,
                /^(pub\s+)?trait\s+\w+/,
            ]);
        },
    },

    // ── Java / Kotlin ─────────────────────────────────────────
    {
        extensions: [".java",".kt",".kts"],
        importantKeywords: [
            "class ","interface ","public ","private ","protected ","static ",
            "void ","return ","override ","fun ","val ","var ","import ",
        ],
        structuralSplit(lines) {
            return splitByBraceBlocks(lines, [
                /^(public|private|protected)?\s*(static\s+)?\w+\s+\w+\s*\(/,
                /^(abstract\s+)?class\s+\w+/,
                /^interface\s+\w+/,
                /^(override\s+)?fun\s+\w+/,
            ]);
        },
    },

    // ── C / C++ ───────────────────────────────────────────────
    {
        extensions: [".c",".h",".cpp",".cc",".cxx",".hpp",".hxx"],
        importantKeywords: [
            "#include","#define","#ifdef","#ifndef","struct ","typedef ",
            "void ","int ","char ","return ","static ","extern ","inline ",
        ],
        structuralSplit(lines) {
            return splitByBraceBlocks(lines, [
                /^(static\s+|inline\s+|extern\s+)?\w[\w\s\*]+\s+\w+\s*\(/,
                /^(struct|class|union|enum)\s+\w+/,
                /^#pragma\s+/,
            ]);
        },
    },

    // ── SQL ───────────────────────────────────────────────────
    {
        extensions: [".sql"],
        importantKeywords: [
            "CREATE ","ALTER ","DROP ","INSERT ","UPDATE ","DELETE ","SELECT ",
            "INDEX ","TABLE ","VIEW ","TRIGGER ","PROCEDURE ","FUNCTION ",
            "PRIMARY KEY","FOREIGN KEY","UNIQUE","NOT NULL",
        ],
        structuralSplit(lines) {
            return splitBySqlStatements(lines);
        },
    },

    // ── Plain text / generic ──────────────────────────────────
    {
        extensions: [
            ".txt",".text",".log",".csv",".tsv",
            ".ini",".cfg",".conf",".properties",
        ],
        importantKeywords: [
            "ERROR","WARNING","CRITICAL","TODO","NOTE","IMPORTANT",
            "=","[","#","--",
        ],
        structuralSplit(lines) {
            return splitByParagraph(lines);
        },
    },

];

// Default profile for unknown extensions
const DEFAULT_PROFILE = {
    extensions:       [],
    importantKeywords: [],
    structuralSplit:   splitByParagraph,
};

// ─────────────────────────────────────────────────────────────
// Profile resolver
// ─────────────────────────────────────────────────────────────

function resolveProfile(filePath) {
    const ext = path.extname(filePath).toLowerCase();
    return PROFILES.find(p => p.extensions.includes(ext)) ?? DEFAULT_PROFILE;
}

// ─────────────────────────────────────────────────────────────
// Structural splitters
// Each returns: Array<{ text: string, startLine: number, reason: string }>
// ─────────────────────────────────────────────────────────────

/**
 * Generic: split whenever a line matches one of the trigger patterns.
 * Collects following lines until the next trigger.
 */
function splitByTrigger(lines, triggers, reason = "structural") {
    const chunks = [];
    let current  = [];
    let startLine = 0;

    for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        const isBreak = triggers.some(rx => rx.test(line.trimStart()));

        if (isBreak && current.length > 0) {
            chunks.push({ text: current.join("\n"), startLine, reason });
            current = [];
            startLine = i;
        }
        current.push(line);
    }
    if (current.length > 0) {
        chunks.push({ text: current.join("\n"), startLine, reason });
    }
    return chunks;
}

/** Python-style: trigger on zero-indented structural lines */
function splitByIndentedBlocks(lines, triggers) {
    return splitByTrigger(
        lines,
        triggers.map(rx => new RegExp(`^${rx.source}`)),
        "structural_block"
    );
}

/**
 * Brace-based languages (JS, Go, Rust, Java…)
 * Trigger on a pattern, then consume until matching closing brace.
 */
function splitByBraceBlocks(lines, triggers) {
    const chunks  = [];
    let i         = 0;

    while (i < lines.length) {
        const line      = lines[i].trimStart();
        const isHeader  = triggers.some(rx => rx.test(line));

        if (isHeader) {
            const startLine = i;
            const block     = [lines[i]];
            let depth       = countBraces(lines[i]);
            i++;

            // consume until depth returns to 0 (or we hit another header at depth 0)
            while (i < lines.length) {
                block.push(lines[i]);
                depth += countBraces(lines[i]);
                i++;
                if (depth <= 0) break;
            }
            chunks.push({ text: block.join("\n"), startLine, reason: "structural_block" });
        } else {
            i++;
        }
    }

    // Collect non-block lines (imports, top-level constants, comments) as a header chunk
    const blockLines = new Set(chunks.flatMap(c =>
        Array.from({ length: c.text.split("\n").length }, (_, j) => c.startLine + j)
    ));
    const headerLines = lines.filter((_, idx) => !blockLines.has(idx));
    if (headerLines.length > 0) {
        chunks.unshift({ text: headerLines.join("\n"), startLine: 0, reason: "structural_start" });
    }

    return chunks;
}

function countBraces(line) {
    let d = 0;
    for (const ch of line) {
        if (ch === "{") d++;
        else if (ch === "}") d--;
    }
    return d;
}

/** Markdown: split on heading lines */
function splitByHeadings(lines, headingRx) {
    return splitByTrigger(lines, [headingRx], "heading");
}

/** RST: headings are identified by underline characters */
function splitByRstHeadings(lines) {
    const UNDERLINE_RX = /^[=\-~^"'`#*+<>]{3,}$/;
    const triggers     = [];
    // Find lines that are followed by an underline — that's a heading
    const headingLines = new Set();
    for (let i = 0; i < lines.length - 1; i++) {
        if (UNDERLINE_RX.test(lines[i + 1]) && lines[i].trim().length > 0) {
            headingLines.add(i);
        }
    }
    // Split at heading positions
    const chunks  = [];
    let current   = [];
    let startLine = 0;
    for (let i = 0; i < lines.length; i++) {
        if (headingLines.has(i) && current.length > 0) {
            chunks.push({ text: current.join("\n"), startLine, reason: "heading" });
            current   = [];
            startLine = i;
        }
        current.push(lines[i]);
    }
    if (current.length > 0) chunks.push({ text: current.join("\n"), startLine, reason: "heading" });
    return chunks;
}

/** HTML/XML: split on block-level tag openings */
function splitByTagBlocks(lines, tagRx) {
    return splitByTrigger(lines, tagRx, "html_block");
}

/** JSON: split on top-level key-value pairs */
function splitByJsonTopLevel(lines) {
    const chunks  = [];
    let current   = [];
    let startLine = 0;
    let depth     = 0;

    for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        for (const ch of line) {
            if (ch === "{" || ch === "[") depth++;
            else if (ch === "}" || ch === "]") depth--;
        }
        current.push(line);

        // At depth 1, a closing of a top-level value means chunk boundary
        if (depth === 1 && current.length > 1 &&
            (line.trimEnd().endsWith(",") || line.trimEnd().endsWith("}") || line.trimEnd().endsWith("]"))) {
            chunks.push({ text: current.join("\n"), startLine, reason: "json_key" });
            current   = [];
            startLine = i + 1;
        }
    }
    if (current.length > 0) chunks.push({ text: current.join("\n"), startLine, reason: "json_key" });
    return chunks;
}

/** YAML: split on zero-indented keys */
function splitByYamlTopLevel(lines) {
    const TOP_KEY_RX = /^[a-zA-Z_][\w-]*\s*:/;
    return splitByTrigger(lines, [TOP_KEY_RX], "yaml_key");
}

/** TOML: split on section headers [section] */
function splitByTomlSections(lines) {
    return splitByTrigger(lines, [/^\[[\w.]+\]/], "toml_section");
}

/** SQL: split on statement boundaries (semicolons / CREATE / ALTER …) */
function splitBySqlStatements(lines) {
    const STMT_START = /^(CREATE|ALTER|DROP|INSERT|UPDATE|DELETE|SELECT|WITH|PRAGMA|COMMENT)/i;
    const chunks  = [];
    let current   = [];
    let startLine = 0;

    for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        if (STMT_START.test(line.trimStart()) && current.length > 0) {
            chunks.push({ text: current.join("\n"), startLine, reason: "sql_statement" });
            current   = [];
            startLine = i;
        }
        current.push(line);
        // Also split on semicolons — statement end
        if (line.trimEnd().endsWith(";") && current.length > 0) {
            chunks.push({ text: current.join("\n"), startLine, reason: "sql_statement" });
            current   = [];
            startLine = i + 1;
        }
    }
    if (current.length > 0) chunks.push({ text: current.join("\n"), startLine, reason: "sql_statement" });
    return chunks;
}

/** Generic: split on blank-line paragraph boundaries */
function splitByParagraph(lines) {
    const chunks  = [];
    let current   = [];
    let startLine = 0;

    for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        if (line.trim() === "" && current.length > 0) {
            chunks.push({ text: current.join("\n"), startLine, reason: "paragraph" });
            current   = [];
            startLine = i + 1;
        } else if (line.trim() !== "") {
            current.push(line);
        }
    }
    if (current.length > 0) chunks.push({ text: current.join("\n"), startLine, reason: "paragraph" });
    return chunks;
}

// ─────────────────────────────────────────────────────────────
// Importance scoring
//
// Score = weighted sum of:
//   lexicalDensity    — unique meaningful words / total words
//   keywordHits       — profile-specific important keyword matches
//   technicalDensity  — numbers, acronyms, domain-specific patterns
//   positionBias      — structural position hint (start/end are anchors)
//
// All components normalized to 0–1 before weighting.
// Final score is 0–1.
// ─────────────────────────────────────────────────────────────

const WEIGHTS = {
    lexicalDensity:   0.30,
    keywordHits:      0.40,
    technicalDensity: 0.20,
    positionBias:     0.10,
};

function scoreChunk(chunk, allChunks, profile, totalChunks) {
    const text  = chunk.text;
    const words = text.match(/\b\w+\b/g) ?? [];

    if (words.length < 3) return 0;

    // ── 1. Lexical density ────────────────────────────────────
    const contentWords  = words.filter(w => w.length > 2 && !STOPWORDS.has(w.toLowerCase()));
    const uniqueContent = new Set(contentWords.map(w => w.toLowerCase()));
    const lexicalDensity = uniqueContent.size / Math.max(contentWords.length, 1);

    // ── 2. Keyword hits ───────────────────────────────────────
    let keywordHits = 0;
    for (const kw of profile.importantKeywords) {
        if (text.includes(kw)) keywordHits++;
    }
    // Normalize: more than 5 hits = max score
    const keywordScore = Math.min(keywordHits / 5, 1);

    // ── 3. Technical density ──────────────────────────────────
    // Counts: numbers, ALL_CAPS acronyms, camelCase identifiers,
    //         technical suffixes, operators
    const techMatches = (text.match(
        /\d+\.?\d*|[A-Z]{2,}|\b\w+(?:tion|ics|sis|ment|ize|ify|ance|ence)\b|[=<>!]{1,2}|[:;{}()[\]]/g
    ) ?? []).length;
    const technicalDensity = Math.min(techMatches / Math.max(words.length, 1), 1);

    // ── 4. Position bias ──────────────────────────────────────
    // Structural anchors (start/end of file) always get a bonus.
    // We use the chunk's position in the full chunk list.
    const positionFraction = chunk.startLine / Math.max(totalChunks - 1, 1);
    let positionBias = 0;
    if (chunk.reason === "structural_start") positionBias = 1.0;
    else if (chunk.reason === "structural_end") positionBias = 0.9;
    else if (positionFraction < 0.15) positionBias = 0.8;     // near top
    else if (positionFraction > 0.85) positionBias = 0.7;     // near bottom
    else positionBias = 0.3;                                    // middle

    // ── Final weighted score ──────────────────────────────────
    return (
        lexicalDensity   * WEIGHTS.lexicalDensity   +
        keywordScore     * WEIGHTS.keywordHits       +
        technicalDensity * WEIGHTS.technicalDensity  +
        positionBias     * WEIGHTS.positionBias
    );
}

// ─────────────────────────────────────────────────────────────
// Coverage selector
//
// Rules (from our design discussion):
//   A. Always include structural_start (first structural unit)
//   B. Always include structural_end (last structural unit)
//   C. Fill remaining slots with highest-scored middle chunks
//   D. Guarantee at least 1 chunk from each third of the file
//      (top / middle / bottom coverage guarantee)
// ─────────────────────────────────────────────────────────────

function selectBestChunks(scoredChunks, maxChunks) {
    if (scoredChunks.length <= maxChunks) return scoredChunks;

    const n       = scoredChunks.length;
    const third   = Math.floor(n / 3);
    const selected = new Set();

    // A. Structural anchors
    const startChunk = scoredChunks.find(c => c.reason === "structural_start")
        ?? scoredChunks[0];
    const endChunk   = scoredChunks.find(c => c.reason === "structural_end")
        ?? scoredChunks[n - 1];

    selected.add(startChunk.idx);
    selected.add(endChunk.idx);

    // D. Coverage guarantee: best from each third
    const thirds = [
        scoredChunks.slice(0, third),
        scoredChunks.slice(third, 2 * third),
        scoredChunks.slice(2 * third),
    ];
    for (const group of thirds) {
        if (group.length === 0) continue;
        const best = group.reduce((a, b) => a.score > b.score ? a : b);
        selected.add(best.idx);
    }

    // C. Fill remaining slots with highest-scored chunks not yet selected
    const remaining = scoredChunks
        .filter(c => !selected.has(c.idx))
        .sort((a, b) => b.score - a.score);

    for (const chunk of remaining) {
        if (selected.size >= maxChunks) break;
        selected.add(chunk.idx);
    }

    // Return in original file order
    return scoredChunks
        .filter(c => selected.has(c.idx))
        .sort((a, b) => a.startLine - b.startLine);
}

// ─────────────────────────────────────────────────────────────
// Overflow: split oversized structural chunks into word windows
// Called when a single structural unit is too long.
// ─────────────────────────────────────────────────────────────

function splitOversizedChunk(chunk) {
    const words  = chunk.text.split(/\s+/);
    if (words.length <= WORDS_PER_CHUNK) return [chunk];

    const subChunks = [];
    const step      = Math.floor(WORDS_PER_CHUNK / 2);  // 50% overlap

    for (let i = 0; i < words.length; i += step) {
        const slice = words.slice(i, i + WORDS_PER_CHUNK).join(" ");
        if (slice.trim().length < MIN_CHUNK_CHARS) continue;
        subChunks.push({
            ...chunk,
            text:      slice,
            startLine: chunk.startLine + Math.floor(i / 10), // approximate
            reason:    chunk.reason + "_overflow",
        });
    }
    return subChunks;
}

// ─────────────────────────────────────────────────────────────
// Index sizing — how many chunks to target per file size
// ─────────────────────────────────────────────────────────────

function targetChunkCount(fileSizeBytes) {
    if (fileSizeBytes < 5_000)   return 3;   // < 5KB:   small file, few chunks
    if (fileSizeBytes < 50_000)  return 5;   // < 50KB:  medium
    if (fileSizeBytes < 200_000) return 8;   // < 200KB: large
    return MAX_CHUNKS;                        // >= 200KB: max
}

// ─────────────────────────────────────────────────────────────
// Public API
// ─────────────────────────────────────────────────────────────

/**
 * Extract the best chunks from a file.
 *
 * @param {string} filePath   - Absolute path to the file
 * @param {object} [options]
 * @param {number} [options.maxChunks]     - Override max chunks (default: size-based)
 * @param {number} [options.charLimit]     - Override char limit per chunk (default: 500)
 *
 * @returns {Array<{
 *   index:            number,
 *   text:             string,
 *   startLine:        number,
 *   charOffset:       number,
 *   importance_score: number,   // 0–1
 *   selection_reason: string,
 * }>}
 */
export function extractChunks(filePath, options = {}) {
    // ── Read file ─────────────────────────────────────────────
    let raw;
    try {
        raw = fs.readFileSync(filePath, "utf8");
    } catch (err) {
        console.warn(`[Chunker] could not read ${filePath}: ${err.message}`);
        return [];
    }

    if (!raw || raw.trim().length === 0) return [];

    const fileSizeBytes = Buffer.byteLength(raw, "utf8");
    const maxChunks     = options.maxChunks ?? targetChunkCount(fileSizeBytes);
    const charLimit     = options.charLimit ?? CHUNK_CHAR_LIMIT;

    const lines   = raw.split(/\r?\n/);
    const profile = resolveProfile(filePath);

    // ── Structural split ──────────────────────────────────────
    let rawChunks = profile.structuralSplit(lines);

    // Tag first and last for position-bias anchors
    if (rawChunks.length > 0) {
        rawChunks[0].reason                    = "structural_start";
        rawChunks[rawChunks.length - 1].reason = "structural_end";
    }

    // ── Expand oversized chunks ───────────────────────────────
    const expanded = rawChunks.flatMap(splitOversizedChunk);

    // ── Filter trivially small chunks ────────────────────────
    const viable = expanded.filter(c => c.text.trim().length >= MIN_CHUNK_CHARS);

    if (viable.length === 0) return [];

    // ── Score each chunk ──────────────────────────────────────
    const totalLines = lines.length;
    const scored     = viable.map((chunk, idx) => ({
        ...chunk,
        idx,
        score: scoreChunk(chunk, viable, profile, totalLines),
    }));

    // ── Select best chunks (coverage-aware) ──────────────────
    const selected = selectBestChunks(scored, maxChunks);

    // ── Build final output ────────────────────────────────────
    // Compute charOffset for each selected chunk
    const lineOffsets = buildLineOffsets(raw);

    return selected.map((chunk, outputIdx) => ({
        index:            outputIdx,
        text:             chunk.text.slice(0, charLimit),
        startLine:        chunk.startLine,
        charOffset:       lineOffsets[chunk.startLine] ?? 0,
        importance_score: parseFloat(chunk.score.toFixed(4)),
        selection_reason: chunk.reason,
    }));
}

/**
 * Build a map of lineNumber → charOffset for efficient charOffset lookup.
 */
function buildLineOffsets(raw) {
    const offsets = [0];
    for (let i = 0; i < raw.length; i++) {
        if (raw[i] === "\n") offsets.push(i + 1);
    }
    return offsets;
}

/**
 * Convenience: extract chunks and return only the text strings.
 * Used when you just want the text to embed, without metadata.
 */
export function extractChunkTexts(filePath, options = {}) {
    return extractChunks(filePath, options).map(c => c.text);
}

/**
 * Determine the index strategy label for a file.
 * Matches the index_strategy values in fsIndex.js fs_nodes table.
 */
export function resolveIndexStrategy(fileSizeBytes) {
    if (fileSizeBytes < 5_000)   return "full";
    if (fileSizeBytes < 200_000) return "chunk_score";
    if (fileSizeBytes < 5_000_000) return "sample";
    return null; // too large — skip
}