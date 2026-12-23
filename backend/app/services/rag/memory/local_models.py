"""
    Pipeline:
  1. **NLP (spaCy)** — sentence segmentation, stop-word removal, NER,
     POS tagging, lemmatization for high-quality extraction.
  2. **SLM (Qwen2.5-0.5B-Instruct via llama-cpp)** — local small language
     model for classification into memory types.
  3. **Heuristic importance scoring** — NER entity density, specificity
     markers, sentence structure analysis.
"""

import json
import logging
import os
import re
from functools import lru_cache
from pathlib import Path

import spacy

from app.services.rag.embeddings.client import batch_embed, cosine_similarity

logger = logging.getLogger(__name__)

# ─── Model directory ─────────────────────────────────────────────────────────

_MODEL_DIR = Path(__file__).resolve().parents[2] / "models"
_GGUF_FILENAME = "qwen2.5-0.5b-instruct-q4_k_m.gguf"

# ─── Lazy-loaded singletons ──────────────────────────────────────────────────


@lru_cache(maxsize=1)
def _get_nlp():
    """Load the spaCy English pipeline (small, ~12 MB)."""
    try:
        return spacy.load("en_core_web_sm")
    except OSError:
        # Download the English model on first use when it is not installed.
        logger.info("Downloading spaCy en_core_web_sm model …")
        from spacy.cli import download as spacy_download
        spacy_download("en_core_web_sm")
        return spacy.load("en_core_web_sm")





# ─── NLP-based extraction ────────────────────────────────────────────────────

# Greeting / filler patterns (checked AFTER lemmatization)
_FILLER_LEMMAS: set[str] = {
    "hi", "hey", "hello", "yo",
    "thanks", "thank", "thx",
    "ok", "okay", "sure", "yes", "no", "yep", "nope", "yeah", "nah",
    "bye", "goodbye", "later",
    "hmm", "hm", "um", "uh", "lol", "haha", "hehe",
    "please", "cool", "nice", "great", "awesome", "fine",
}

# Minimum non-stop-word tokens for a sentence to be considered
_MIN_CONTENT_TOKENS = 3


def extract_candidates(message: str) -> list[dict]:
    """Split a message into sentences and attach NLP metadata for scoring."""
    nlp = _get_nlp()
    doc = nlp(message)

    candidates = []
    for sent in doc.sents:
        sent_text = sent.text.strip()
        # Ignore empty fragments and very short text that lacks enough context.
        if not sent_text or len(sent_text) < 5:
            continue

        # Collect meaningful lemma forms for content-richness heuristics.
        content_lemmas = [
            token.lemma_.lower()
            for token in sent
            if not token.is_stop and not token.is_punct and not token.is_space
        ]

        # Collect named entities for later importance and memory classification.
        entities = [
            {"text": ent.text, "label": ent.label_}
            for ent in sent.ents
        ]

        candidates.append({
            "text": sent_text,
            "entities": entities,
            "lemmas": content_lemmas,
        })

    return candidates


# ─── SLM-based classification ────────────────────────────────────────────────

_CLASSIFICATION_PROMPT = """You are an advanced memory classifier. Classify the following text into exactly ONE category.

Categories:
- GLOBAL_SEMANTIC: ANY lasting personal fact, preference, identity, skill, rule, or belief. If the user tells you their name, how to address them, what they like (e.g. music, tech), or gives a permanent instruction (e.g. "call me X", "I prefer dark mode"), it MUST be GLOBAL_SEMANTIC.
- GLOBAL_EPISODIC: A specific past event or action tied to a point in time (e.g. "I visited Paris last summer", "I wrote code yesterday").
- CHAT_SEMANTIC: Temporary context only relevant to the immediate task (e.g. "Read this file", "Fix the bug on line 42", "Help me with this error").
- IGNORE: Greetings, filler, direct search commands (e.g. "Find my picture"), or non-memorable fluff.

Text: "{text}"

CRITICAL INSTRUCTION: Respond with EXACTLY ONE category name and NOTHING ELSE. Do not include markdown or reasoning."""


def classify(candidate: dict) -> tuple[str, float]:
    """
    Classify a candidate using the Groq API (Qwen).

    Parameters:
        candidate: dict with "text", "entities", "lemmas" keys

    Returns:
        (memory_type, confidence) e.g. ("GLOBAL_SEMANTIC", 0.85)
    """
    text = candidate["text"]

    try:
        from app.core.config import settings
        from groq import Groq

        api_key = settings.GROQ_API_KEY
        if not api_key:
            raise ValueError("GROQ_API_KEY is not set in config.")

        client = Groq(api_key=api_key)

        # Deterministic decoding makes category selection consistent.
        completion = client.chat.completions.create(
            model="qwen/qwen3.8-27b",
            messages=[
                {"role": "user", "content": _CLASSIFICATION_PROMPT.format(text=text)}
            ],
            temperature=0.0,
        )

        raw = completion.choices[0].message.content.strip().upper()

        valid_types = {"GLOBAL_SEMANTIC", "GLOBAL_EPISODIC", "CHAT_SEMANTIC", "IGNORE"}
        for vtype in valid_types:
            if vtype in raw:
                # The category is normalized; confidence reflects the fixed LLM path.
                return vtype, 0.85

        # If the model gives an unexpected answer, use the local embedding fallback.
        logger.debug("LLM returned unexpected classification: %s falling back to embedding similarity", raw)
        return _classify_by_embedding(text)

    except Exception as exc:
        # Any API or configuration failure falls back instead of dropping the message.
        logger.warning("LLM classification failed, falling back to embedding similarity: %s", exc)
        return _classify_by_embedding(text)


# ─── Embedding-similarity fallback ───────────────────────────────────────────

import numpy as np

_LABEL_PROTOTYPES: dict[str, list[str]] = {
    "GLOBAL_SEMANTIC": [
        "personal fact or preference that is always true",
        "user's name, age, location, job, or identity",
        "general knowledge or lasting belief the user holds",
        "a skill, hobby, or interest the user has",
    ],
    "GLOBAL_EPISODIC": [
        "a specific event or experience that happened",
        "something the user did or witnessed at a point in time",
        "a past occurrence, milestone, or dated activity",
    ],
    "CHAT_SEMANTIC": [
        "context relevant only to this specific conversation",
        "a temporary preference or decision for this task",
        "information meaningful only within this chat session",
    ],
}

_CLASSIFICATION_THRESHOLD = 0.35


@lru_cache(maxsize=1)
def _label_embeddings() -> dict[str, np.ndarray]:
    """Compute and cache mean prototype embedding per label."""
    result = {}
    for label, descriptions in _LABEL_PROTOTYPES.items():
        embs = batch_embed(descriptions)
        # Averaging representative descriptions creates a robust class prototype.
        result[label] = np.mean(embs, axis=0)
    return result


def _classify_by_embedding(text: str) -> tuple[str, float]:
    """Fallback: cosine similarity against label prototypes."""
    label_embs = _label_embeddings()
    candidate_emb = batch_embed([text])[0]

    best_label = "IGNORE"
    best_score = 0.0

    for label, proto_emb in label_embs.items():
        score = cosine_similarity(candidate_emb, proto_emb)
        if score > best_score:
            best_score = score
            best_label = label

    # Similarity below the threshold indicates filler or non-memorable text.
    if best_score < _CLASSIFICATION_THRESHOLD:
        return "IGNORE", best_score

    return best_label, best_score


# ─── Importance scoring (NER-enhanced heuristics) ────────────────────────────

_NUMBER_RE = re.compile(r"\d+")
_DATE_RE = re.compile(
    r"\b(?:\d{1,2}[/-]\d{1,2}[/-]\d{2,4}|"
    r"(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)\w*\s+\d{1,2})\b",
    re.IGNORECASE,
)
_IDENTITY_MARKERS = re.compile(
    r"\b(?:I am|I'm|my name is|I work|I live|I have|I like|I love|I hate|"
    r"I prefer|I always|I never|I was born|I studied)\b",
    re.IGNORECASE,
)

# spaCy NER labels that signal high-importance content
_HIGH_VALUE_ENTITY_LABELS = {"PERSON", "ORG", "GPE", "DATE", "EVENT", "WORK_OF_ART", "FAC"}


def importance_score(candidate: dict) -> float:
    """
    Importance score in [0.0, 1.0] using NER entities + heuristics.

    Parameters:
        candidate: dict with "text", "entities", "lemmas" keys
    """
    text = candidate["text"]
    entities = candidate["entities"]
    lemmas = candidate["lemmas"]

    score = 0.0

    # NER entities that usually identify durable, specific information.
    high_value_ents = [e for e in entities if e["label"] in _HIGH_VALUE_ENTITY_LABELS]
    if high_value_ents:
        score += min(0.30, 0.15 * len(high_value_ents))

    # Other entity types add a smaller general relevance bonus.
    if entities:
        score += 0.10

    # Longer, more detailed sentences receive additional relevance credit.
    if len(lemmas) >= 5:
        score += 0.10
    if len(lemmas) >= 10:
        score += 0.05

    # Numbers and dates suggest concrete facts rather than general prose.
    if _NUMBER_RE.search(text):
        score += 0.10

    if _DATE_RE.search(text):
        score += 0.10

    # Explicit self-statements are strong indicators of lasting personal context.
    if _IDENTITY_MARKERS.search(text):
        score += 0.20

    # Every extracted sentence starts with a small baseline relevance score.
    score += 0.20

    # Clamp the final score so downstream code always receives a 0–1 value.
    return min(1.0, score)
