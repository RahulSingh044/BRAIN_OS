from pydantic import BaseModel
from typing import Optional


class PlanRequest(BaseModel):
    prompt: str


class PlanResponse(BaseModel):
    plan: str


class AnswerRequest(BaseModel):
    prompt: str
    # File-system candidates retrieved client-side (what the planner/executor found)
    data: Optional[str] = None
    # Memory block the client already retrieved from its local RAG store
    context: Optional[str] = None


class TranscriptMessage(BaseModel):
    role: str
    content: str


class UpdateRequest(BaseModel):
    user_id: str
    chat_id: Optional[str] = None
    message: str
    # Latest chat messages (client-owned), including this turn's exchange,
    # used for working-memory extraction.
    recent_transcript: list[TranscriptMessage] = []
    # Client sets this on the first turn of a new chat so the server knows to
    # generate a title (it can no longer infer "first message" from the DB).
    is_new_chat: bool = False


class AnswerResponse(BaseModel):
    response: dict


class QueryResultSource(BaseModel):
    path: str
    name: Optional[str] = None
    summary: Optional[str] = None
    last_accessed: Optional[str] = None
    deleted: bool = False
    deleted_at: Optional[str] = None
    passage: Optional[str] = None
    score: float = 0.0


class QueryAnswerRequest(BaseModel):
    query: str
    intent: str
    confidence: str
    expanded: bool = False
    time_range: Optional[str] = None
    results: list[QueryResultSource]


class QueryAnswerResponse(BaseModel):
    answer: str
