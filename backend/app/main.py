from fastapi import FastAPI
import app.models  # noqa: F401
from app.api.v1.auth import router as auth_router
from app.api.v1.users import router as user_router
from app.api.v1.context import router as context_router
from app.api.v1.semantic_analyzer import router as semantic_router
from fastapi.middleware.cors import CORSMiddleware

app = FastAPI()

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(auth_router, prefix="/api/v1")
app.include_router(user_router, prefix="/api/v1")
app.include_router(semantic_router, prefix="/api/v1")
app.include_router(context_router, prefix="/api/v1")
