from fastapi import FastAPI
import app.models  # noqa: F401
from app.api.v1.auth import router as auth_router
from app.api.v1.users import router as user_router
from app.api.v1.file_system import router as file_system_router
from app.api.v1.brain import router as brain_router
from app.api.v1.image import router as image_router
from app.api.v1.timeline import router as timeline_router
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
app.include_router(file_system_router, prefix="/api/v1")
app.include_router(brain_router, prefix="/api/v1")
app.include_router(image_router, prefix="/api/v1")
app.include_router(timeline_router, prefix="/api/v1")
