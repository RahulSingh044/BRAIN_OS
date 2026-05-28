import hashlib
import logging
from asyncio import get_event_loop
from functools import partial

from fastapi import APIRouter, HTTPException

from app.schemas.file_system import (
    chunkRequest,
    QueryAnswerRequest,
    QueryAnswerResponse,
    SummaryRequest,
    SummaryResponse,
    LLMProxyRequest,
    LLMProxyResponse,
)
from app.core.config import settings
from app.services.file_system.answer import generate_query_answer
from app.services.file_system.summary import generate_summary, _heuristic_fallback
from app.services.file_system.embedding import get_embedding_model

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/file-system", tags=["file-system"])

_cache: dict[str, str] = {}


def _cache_key(req: SummaryRequest) -> str:
    content = "|".join(c["text"] for c in req.chunks)
    return hashlib.sha1(content.encode()).hexdigest()


# ── /summary ──────────────────────────────────────────────────

@router.post("/summary", response_model=SummaryResponse)
async def generate_file_summary(req: SummaryRequest):
    if not req.chunks:
        raise HTTPException(status_code=400, detail="No chunks provided")

    # Cache hit — skip LLM entirely
    key = _cache_key(req)
    if key in _cache:
        logger.debug("[summary] Cache hit for %s", req.file_name)
        embedding = get_embedding_model(_cache[key])
        return SummaryResponse(summary=_cache[key], embedding=embedding)

    # Run the synchronous Groq call in a thread pool so we don't block
    # FastAPI's async event loop
    loop = get_event_loop()
    try:
        summary = await loop.run_in_executor(None, partial(generate_summary, req))
        _cache[key] = summary
    except Exception as e:
        logger.error("[summary] LLM failed for %s — using heuristic. Error: %s", req.file_name, e)
        summary = _heuristic_fallback(req)

    embedding = get_embedding_model(summary)
    return SummaryResponse(summary=summary, embedding=embedding)


# ── /embed ────────────────────────────────────────────────────

@router.post("/embed")
def get_embedding(req: chunkRequest):
    return get_embedding_model(req.text)


@router.post("/answer-legacy", response_model=QueryAnswerResponse)
async def generate_search_answer(req: QueryAnswerRequest):
    """Legacy answer endpoint used by the old semantic search flow (takes req.results[])."""
    if not req.results:
        return QueryAnswerResponse(answer="I couldn't find a confident match in your indexed files.")

    loop = get_event_loop()
    try:
        answer = await loop.run_in_executor(None, partial(generate_query_answer, req))
    except Exception as e:
        logger.error("[answer] LLM failed, using grounded fallback. Error: %s", e)
        top = req.results[0]
        prefix = "I couldn't find a confident match, but the closest result is" if req.confidence == "low" else "The best match is"
        answer = f"{prefix} {top.path}. {top.summary or ''}".strip()

    return QueryAnswerResponse(answer=answer)


# ── /plan ──────────────────────────────────────────────────────────────────

@router.post("/plan", response_model=LLMProxyResponse)
async def llm_plan(req: LLMProxyRequest):
    """Generic LLM proxy used by the pipeline planner phase.
    Accepts a system prompt + user message, returns the raw LLM text as {answer}.
    """
    from groq import Groq
    from functools import partial
    from asyncio import get_event_loop

    if not settings.GROQ_API_KEY:
        raise HTTPException(status_code=500, detail="GROQ_API_KEY is not configured")

    def _call():
        client = Groq(api_key=settings.GROQ_API_KEY)
        completion = client.chat.completions.create(
            model=settings.GROQ_MODEL,
            messages=[
                {"role": "system", "content": req.system},
                {"role": "user", "content": req.message},
            ],
            temperature=0.1,
            max_tokens=512,
        )
        return completion.choices[0].message.content

    loop = get_event_loop()
    try:
        text = await loop.run_in_executor(None, partial(_call))
    except Exception as e:
        logger.error("[plan] LLM call failed: %s", e)
        raise HTTPException(status_code=502, detail=str(e))

    return LLMProxyResponse(answer=text)


# ── /answer-llm ───────────────────────────────────────────────────────────
# Note: The existing /answer route above takes QueryAnswerRequest (with req.results).
# This new /answer endpoint (below) is the generic proxy called by pipeline.js with
# { system, message } — the two routes are distinguished by the request body shape,
# but FastAPI picks by path. We expose this at a distinct path to avoid conflicts.
# The pipeline.js calls /file-system/answer, so we override it here cleanly:

@router.post("/answer", response_model=LLMProxyResponse, include_in_schema=False)
async def llm_answer_proxy(req: LLMProxyRequest):
    """Generic LLM proxy used by the pipeline answer-generation phase.
    Accepts a system prompt + user message, returns raw LLM JSON text as {answer}.
    """
    from groq import Groq
    from functools import partial
    from asyncio import get_event_loop

    if not settings.GROQ_API_KEY:
        raise HTTPException(status_code=500, detail="GROQ_API_KEY is not configured")

    def _call():
        client = Groq(api_key=settings.GROQ_API_KEY)
        completion = client.chat.completions.create(
            model=settings.GROQ_MODEL,
            messages=[
                {"role": "system", "content": req.system},
                {"role": "user", "content": req.message},
            ],
            temperature=0.15,
            max_tokens=2048,
        )
        return completion.choices[0].message.content

    loop = get_event_loop()
    try:
        text = await loop.run_in_executor(None, partial(_call))
    except Exception as e:
        logger.error("[answer-llm] LLM call failed: %s", e)
        raise HTTPException(status_code=502, detail=str(e))

    return LLMProxyResponse(answer=text)
