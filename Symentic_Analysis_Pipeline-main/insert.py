# from bleach import clean
from dotenv import load_dotenv
from ml_utils import preprocess_text, model
from LLMX import infer_semantic_text
from supabase import create_client
import os

load_dotenv()

SUPABASE_URL = os.getenv("SUPABASE_URL")
SUPABASE_KEY = os.getenv("SUPABASE_KEY")

supabase = create_client(SUPABASE_URL, SUPABASE_KEY)

def insert_note(file_name, text, path):
    # Keep backward compatibility or just update usage
    clean = preprocess_text(text)
    
    summaries = infer_semantic_text(clean)
    summary = summaries[0] if summaries and summaries[0] else "!-!"


    embedding = model.encode(summary).tolist()
    
    supabase.table("notes").insert({
        "file_name": file_name,
        "content": clean,
        "summary": summary,
        "embedding": embedding,
        "path": path
    }).execute()

def insert_notes_batch(notes_data):
    """
    notes_data: List of dicts or objects with title, content, path
    """
    # 1. Preprocess all texts
    texts = [n.content for n in notes_data]
    
    # 2. Batch encode (faster)
    # We need to preprocess individually if using clean logic, but current logic is just lower()
    clean_texts = [preprocess_text(t) for t in texts]

    summary = [
        infer_semantic_text(i)[0] if infer_semantic_text(i) else "!-!"
        for i in clean_texts
    ]

    
    # 3. Model encode batch
    embeddings = model.encode(summary).tolist()
    
    # 4. Prepare payload
    rows = []
    for i, note in enumerate(notes_data):
        rows.append({
            "file_name": note.title,
            "content": clean_texts[i],
            "summary": summary[i],
            "embedding": embeddings[i],
            "path": note.path
        })
        
    # 5. Batch insert
    # Supabase might limit batch size, but 100 is usually safe.
    supabase.table("notes").insert(rows).execute()