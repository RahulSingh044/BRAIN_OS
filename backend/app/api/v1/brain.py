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
    """Ingestion endpoint for updating RAG memories synchronously."""
    from app.services.rag.memory.tasks import process_message_task
    from functools import partial
    from asyncio import get_event_loop
    from app.core.rag_database import get_sqlite
    import uuid
    
    try:
                # Save the user's message to the DB first
        conn = await get_sqlite()
        try:
            # Check if this is the first message in the chat
            cursor = await conn.execute("SELECT COUNT(*) FROM messages WHERE chat_id = ?", (req.chat_id,))
            msg_count = await cursor.fetchone()
            
            title = None
            if msg_count[0] == 0:
                from app.services.rag.llm.client import generate_chat_title
                loop = get_event_loop()
                try:
                    title = await loop.run_in_executor(None, partial(generate_chat_title, req.message))
                except Exception as e:
                    logger.error(f"Title generation failed: {e}")
                    title = "New Chat"
                
                # Update the existing chat row created by the JS frontend
                await conn.execute("UPDATE chats SET title = ? WHERE id = ?", (title, req.chat_id))
                # Just in case the frontend didn't create it, ensure it exists
                await conn.execute("INSERT OR IGNORE INTO chats (id, user_id, title) VALUES (?, ?, ?)", (req.chat_id, req.user_id, title))

            # Save the user message
            await conn.execute("INSERT INTO messages (id, chat_id, role, content) VALUES (?, ?, 'user', ?)", (str(uuid.uuid4()), req.chat_id, req.message))
            await conn.commit()
        finally:
            await conn.close()

        # Run the celery task synchronously in an executor so we don't freeze the FastAPI event loop
        loop = get_event_loop()
        await loop.run_in_executor(
            None, 
            partial(process_message_task, req.message, str(req.user_id), str(req.chat_id))
        )
        
        success_res = ErrorState(
            success=True,
            message="Update processed successfully",
            status_code=200
        )
        res_dict = success_res.to_dict()
        res_dict["title"] = title
        return JSONResponse(status_code=200, content=res_dict)
    except Exception as e:
        logger.error("[brain/update] Failed to process memory: %s", e)
        error_res = ErrorState(success=False, message="Update failed", status_code=500, details=str(e))
        return JSONResponse(status_code=500, content=error_res.to_dict())


@router.post("/answer")
async def brain_answer(req: AnswerRequest):
    """Generate a natural-language answer from retrieved context data AND python memories."""
    try:
        from groq import Groq
        from uuid import UUID
        from app.services.rag.memory.retrieval import retrieve_context
        from app.core.rag_database import get_sqlite
        import uuid

        if not settings.GROQ_API_KEY:
            error_res = ErrorState(success=False, message="GROQ_API_KEY is not configured", status_code=500)
            return JSONResponse(status_code=500, content=error_res.to_dict())

        # Detect old format (JS sends { data: "..." }) vs new format ({ user_id, chat_id, prompt, context })
        is_old_format = req.data is not None and req.prompt is None

        if is_old_format:
            # Old JS frontend: no memory enrichment, just pass data straight to LLM
            llm_input = req.data
        else:
            # New format: enrich with permanent memories
            memory_block = ""
            if req.user_id and req.chat_id:
                try:
                    memories = await retrieve_context(req.prompt, UUID(req.user_id), UUID(req.chat_id))
                    
                    memory_block = "--- USER PERMANENT MEMORIES ---\n"
                    if memories["global_facts"]:
                        memory_block += "Global Facts:\n" + "\n".join([f"- {f['content']}" for f in memories["global_facts"]]) + "\n"
                    if memories["chat_facts"]:
                        memory_block += "Chat-Specific Facts:\n" + "\n".join([f"- {f['content']}" for f in memories["chat_facts"]]) + "\n"
                    if memories["episodes"]:
                        memory_block += "Timeline Events:\n" + "\n".join([f"- {f['content']}" for f in memories["episodes"]]) + "\n"
                        
                    wm = memories["working_memory"]
                    if wm:
                        memory_block += f"Current Task: {wm.get('active_task', 'None')}\n"
                        
                except Exception as e:
                    logger.error(f"Failed to fetch memories: {e}")
                    memory_block = ""

            fs_context = req.context or ""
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

        # Save AI's response to the messages table so context is retained
        if not is_old_format and req.chat_id:
            conn = await get_sqlite()
            try:
                await conn.execute("INSERT INTO messages (id, chat_id, role, content) VALUES (?, ?, 'assistant', ?)", (str(uuid.uuid4()), req.chat_id, text))
                await conn.commit()
            finally:
                await conn.close()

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
