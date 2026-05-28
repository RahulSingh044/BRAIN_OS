from pydantic import BaseModel
from typing import Optional

class SummaryRequest(BaseModel):
    file_name:    str
    extension:    str                  # e.g. ".py" ".md" ".js"
    language:     str                  # e.g. "python" "markdown"
    size_bytes:   int
    chunks: list[dict]
    # each chunk: { text: str, selection_reason: str, importance_score: float }

class SummaryResponse(BaseModel):
    summary:   str
    embedding: list[float]
    
class chunkRequest(BaseModel):
    text: str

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

# ── Generic LLM proxy schemas (used by pipeline /plan and /answer) ──────────

class LLMProxyRequest(BaseModel):
    system: str
    message: str

class LLMProxyResponse(BaseModel):
    answer: str
