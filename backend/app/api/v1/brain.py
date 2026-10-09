import logging
from asyncio import get_event_loop
from datetime import datetime, timezone
from functools import partial

from fastapi import APIRouter
from fastapi.responses import JSONResponse
from app.core.config import settings
from app.core.errorState import ErrorState
from app.schemas.brain import (
    PlanRequest,
    AnswerRequest,
    UpdateRequest,
    QueryAnswerRequest,
)
from app.prompts.file_system_planner import file_system_planner_prompt
from app.prompts.file_system_answer import file_system_answer_prompt
from app.services.file_system.answer import generate_query_answer

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/brain", tags=["Brain"])


# ── /plan ─────────────────────────────────────────────────────────────────────


@router.post("/plan")
async def brain_plan(req: PlanRequest):
    """Analyse a user prompt and produce a structured retrieval plan."""
    try:
        from groq import Groq

        if not settings.GROQ_API_KEY:
            error_res = ErrorState(
                success=False,
                message="GROQ_API_KEY is not configured",
                status_code=500,
            )
            return JSONResponse(status_code=500, content=error_res.to_dict())

        now_iso = datetime.now(timezone.utc).isoformat()
        system_prompt = file_system_planner_prompt.format(now_iso=now_iso)

        def _call():
            client = Groq(api_key=settings.GROQ_API_KEY)
            completion = client.chat.completions.create(
                model=settings.GROQ_MODEL,
                messages=[
                    {"role": "system", "content": system_prompt},
                    {"role": "user", "content": req.prompt},
                ],
                temperature=0.1,
                max_tokens=512,
            )
            return completion.choices[0].message.content

        loop = get_event_loop()
        try:
            text = await loop.run_in_executor(None, partial(_call))
        except Exception as e:
            logger.error("[brain/plan] LLM call failed: %s", e)
            error_res = ErrorState(
                success=False,
                message="LLM call failed",
                status_code=502,
                details=str(e),
            )
            return JSONResponse(status_code=502, content=error_res.to_dict())

        success_res = ErrorState(
            success=True,
            message="Plan generated successfully",
            status_code=200,
            plan=text,
        )
        return JSONResponse(status_code=200, content=success_res.to_dict())
    except Exception as e:
        error_res = ErrorState(
            success=False,
            message="An unexpected error occurred",
            status_code=500,
            details=str(e),
        )
        return JSONResponse(status_code=500, content=error_res.to_dict())


# ── /answer ───────────────────────────────────────────────────────────────────


@router.post("/update")
async def brain_update(req: UpdateRequest):
    """Extract RAG memory from a message — stateless.

    No server-side persistence: the client passes in whatever is needed
    (the recent transcript), and the server returns the extracted memory
    (working memory + new semantic/episodic candidates with embeddings) for
    the client to persist and dedup in its own local store.
    """
    from app.services.rag.memory.orchestrator import extract_memory
    from app.services.rag.llm.client import generate_chat_title

    try:
        loop = get_event_loop()
        transcript = [m.model_dump() for m in req.recent_transcript]

        # The client tells us when a chat is brand new, so we generate a title.
        title = None
        if req.is_new_chat:
            try:
                title = await loop.run_in_executor(None, partial(generate_chat_title, req.message))
            except Exception as e:
                logger.error("Title generation failed: %s", e)
                title = "New Chat"

        memory = await loop.run_in_executor(
            None, partial(extract_memory, req.message, transcript, req.chat_id)
        )

        success_res = ErrorState(
            success=True,
            message="Update processed successfully",
            status_code=200,
        )
        res_dict = success_res.to_dict()
        res_dict["title"] = title
        res_dict["memory"] = memory
        return JSONResponse(status_code=200, content=res_dict)
    except Exception as e:
        logger.error("[brain/update] Failed to process memory: %s", e)
        error_res = ErrorState(success=False, message="Update failed", status_code=500, details=str(e))
        return JSONResponse(status_code=500, content=error_res.to_dict())


@router.post("/answer")
async def brain_answer(req: AnswerRequest):
    """Generate a natural-language answer — stateless.

    All retrieval happens on the client: it passes the file-system candidates
    (``data``) and the memory block it already fetched from its local RAG store
    (``context``). The server only merges them and calls the LLM.
    """
    try:
        from groq import Groq

        if not settings.GROQ_API_KEY:
            error_res = ErrorState(success=False, message="GROQ_API_KEY is not configured", status_code=500)
            return JSONResponse(status_code=500, content=error_res.to_dict())

        memory_block = req.context or ""
        fs_context = req.data or ""
        merged_context = memory_block + "\n\n--- FILE SYSTEM CONTEXT ---\n" + fs_context
        llm_input = f"Context:\n{merged_context}\n\nQuestion: {req.prompt}"

        def _call():
            client = Groq(api_key=settings.GROQ_API_KEY)
            completion = client.chat.completions.create(
                model=settings.GROQ_MODEL,
                messages=[
                    {"role": "system", "content": file_system_answer_prompt},
                    {"role": "user", "content": llm_input},
                ],
                temperature=0.15,
                max_tokens=2048,
            )
            return completion.choices[0].message.content

        loop = get_event_loop()
        try:
            text = await loop.run_in_executor(None, partial(_call))
        except Exception as e:
            logger.error("[brain/answer] LLM call failed: %s", e)
            error_res = ErrorState(success=False, message="LLM call failed", status_code=502, details=str(e))
            return JSONResponse(status_code=502, content=error_res.to_dict())

        success_res = ErrorState(success=True, message="Answer generated successfully", status_code=200, response=text)
        return JSONResponse(status_code=200, content=success_res.to_dict())
    except Exception as e:
        error_res = ErrorState(success=False, message="An unexpected error occurred", status_code=500, details=str(e))
        return JSONResponse(status_code=500, content=error_res.to_dict())


# ── /answer-legacy ────────────────────────────────────────────────────────────


@router.post("/answer-legacy")
async def generate_search_answer(req: QueryAnswerRequest):
    """Legacy answer endpoint used by the old semantic search flow (takes req.results[])."""
    try:
        if not req.results:
            success_res = ErrorState(
                success=True,
                message="No results",
                status_code=200,
                answer="I couldn't find a confident match in your indexed files.",
            )
            return JSONResponse(status_code=200, content=success_res.to_dict())

        loop = get_event_loop()
        try:
            answer = await loop.run_in_executor(
                None, partial(generate_query_answer, req)
            )
        except Exception as e:
            logger.error("[brain/answer-legacy] LLM failed, using grounded fallback. Error: %s", e)
            top = req.results[0]
            prefix = (
                "I couldn't find a confident match, but the closest result is"
                if req.confidence == "low"
                else "The best match is"
            )
            answer = f"{prefix} {top.path}. {top.summary or ''}".strip()

        success_res = ErrorState(
            success=True,
            message="Answer generated successfully",
            status_code=200,
            answer=answer,
        )
        return JSONResponse(status_code=200, content=success_res.to_dict())
    except Exception as e:
        error_res = ErrorState(
            success=False,
            message="An unexpected error occurred",
            status_code=500,
            details=str(e),
        )
        return JSONResponse(status_code=500, content=error_res.to_dict())
