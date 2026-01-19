from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from typing import List

from supabase import create_client
# from textblob import TextBlob
from dotenv import load_dotenv
from pydantic import BaseModel
from fastapi import HTTPException
from insert import insert_note, insert_notes_batch
import os

class SearchRequest(BaseModel):
    query: str
    top_k: int = 5

class NoteItem(BaseModel):
    title: str
    path: str
    content: str

app = FastAPI()

app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:3000"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

from ml_utils import model, preprocess_text

load_dotenv()
SUPABASE_URL = os.getenv("SUPABASE_URL")
SUPABASE_KEY = os.getenv("SUPABASE_KEY")
if not SUPABASE_URL or not SUPABASE_KEY:
    raise ValueError("Supabase URL or Key not found in environment variables.")

supabase = create_client(SUPABASE_URL, SUPABASE_KEY)

Threshold = 0.3

@app.post("/search")
def search(request: SearchRequest):
    try:
        query_embedding = model.encode(preprocess_text(request.query)).tolist()

        response = supabase.rpc(
            "match_notes",
            {
                "query_embedding": query_embedding,
                "match_count": request.top_k
            }
        ).execute()

        result = [rlt for rlt in response.data if rlt['similarity'] > Threshold]

        rslt = []

        if not result:
            return {"message": "match not found"}
        else:
            for row in result:
                rslt.append({
                    "file": row['file_name'],
                    "path": row['path'],
                    "similarity": round(row['similarity'], 3),
                    "summary": row['summary']
                })
    
        return {"results": rslt}

    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

@app.post("/insert")
def insert(notes: List[NoteItem]):
    try:
        insert_notes_batch(notes)
        return {"message": "Insertion successful."}
    except Exception as e:
        import traceback
        traceback.print_exc()
        raise HTTPException(status_code=500, detail=str(e))

@app.get("/")
def read_root():
    return {"message": "Welcome to the Semantic Search API"}