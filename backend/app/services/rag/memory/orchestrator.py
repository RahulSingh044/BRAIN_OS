import logging

from app.core.config import settings
from app.services.rag.embeddings.client import batch_embed
from app.services.rag.memory.local_models import extract_candidates, classify, importance_score

logger = logging.getLogger(__name__)


def extract_memory(
    message: str,
    recent_transcript: list[dict] | None = None,
    chat_id: str | None = None,
) -> dict:
    """Extract memory from a message — purely in-memory, no database access.

    The server is stateless: it only runs the LLM/embedding work and hands the
    results back to the client, which owns all persistence (and dedup/conflict
    resolution, which it does locally against its own sqlite-vec store).

    Returns:
        {
          "working_memory": {active_task, entities_in_focus[], open_questions[]} | None,
          "semantic_memories": [{content, importance, scope, embedding[]}],
          "episodic_memories": [{event, importance, embedding[]}],
        }
    """
    # Normalize an omitted transcript to an empty list for simpler processing.
    recent_transcript = recent_transcript or []

    # ── Working memory — derived from the recent transcript the client sent ──
    # Working memory summarizes the active task and open context across the chat.
    working_memory = None
    if recent_transcript:
        from app.services.rag.llm.client import structured_call

        # Flatten transcript entries into a readable, ordered conversation block.
        recent_text = "\n".join(
            f"{m.get('role')}: {m.get('content')}" for m in recent_transcript
        )
        # Describe the exact JSON fields expected from the structured LLM call.
        schema = '{"active_task": "Short sentence", "entities_in_focus": ["list", "of", "keywords"], "open_questions": ["list", "of", "questions"]}'
        prompt = (
            "Analyze this recent chat transcript and identify the user's current "
            "overarching task, key entities, and unanswered questions.\n\n"
            f"Transcript:\n{recent_text}"
        )
        wm_json = structured_call(prompt, schema)
        if wm_json:
            # Convert missing LLM fields into safe empty values.
            working_memory = {
                "active_task": wm_json.get("active_task", ""),
                "entities_in_focus": wm_json.get("entities_in_focus", []),
                "open_questions": wm_json.get("open_questions", []),
            }

    # ── Candidate extraction + classification + importance ──
    semantics = []
    episodes = []
    for cand in extract_candidates(message) or []:
        # Classify the sentence and calculate a heuristic importance score.
        mem_type, _conf = classify(cand)
        score = importance_score(cand)

        # Explicit global classifications receive a minimum confidence floor.
        if mem_type == "GLOBAL_SEMANTIC":
            score = max(score, 0.85)
        elif mem_type == "GLOBAL_EPISODIC":
            score = max(score, 0.70)

        # Discard low-importance or filler candidates before embedding.
        if score < settings.IMPORTANCE_THRESHOLD:
            continue
        if mem_type in ("GLOBAL_SEMANTIC", "CHAT_SEMANTIC"):
            semantics.append(
                {"content": cand["text"], "importance": score, "is_global": mem_type == "GLOBAL_SEMANTIC"}
            )
        elif mem_type == "GLOBAL_EPISODIC":
            episodes.append({"event": cand["text"], "importance": score})

    # ── Embeddings (server owns the model; client just stores the vectors) ──
    semantic_memories = []
    if semantics:
        # Embed semantic memories in one batch for efficient vector generation.
        embeddings = batch_embed([s["content"] for s in semantics]).tolist()
        for s, emb in zip(semantics, embeddings):
            semantic_memories.append(
                {
                    "content": s["content"],
                    "importance": float(s["importance"]),
                    # Chat memories are scoped to this conversation unless no chat ID exists.
                    "scope": "global" if s["is_global"] else (chat_id or "global"),
                    "embedding": emb,
                }
            )

    episodic_memories = []
    if episodes:
        # Embed episodic events separately so both memory types preserve their shape.
        embeddings = batch_embed([e["event"] for e in episodes]).tolist()
        for e, emb in zip(episodes, embeddings):
            episodic_memories.append(
                {
                    "event": e["event"],
                    "importance": float(e["importance"]),
                    "embedding": emb,
                }
            )

    # Return only extracted memory data; persistence remains the client's responsibility.
    return {
        "working_memory": working_memory,
        "semantic_memories": semantic_memories,
        "episodic_memories": episodic_memories,
    }
