from huggingface_hub import InferenceClient
import time

HF_TOKEN = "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"

# Qwen 2.5 72B Instruct. 
MODEL_ID = "Qwen/Qwen2.5-72B-Instruct"

def infer_semantic_text(content: str):
    """
    Uses the modern 'chat_completion' API which is more stable on the free tier.
    """
    if not content or not content.strip():
        return ["No content provided."]

    snippet = content.strip()[:3000]

    client = InferenceClient(token=HF_TOKEN)

    # Chat Format
    messages = [
        {
            "role": "system", 
            "content": "You are a helpful coding assistant. Summarize the user's input in one simple English sentence."
        },
        {
            "role": "user", 
            "content": snippet
        }
    ]

    print(f"📡 Connecting to {MODEL_ID}...")

    for attempt in range(3):
        try:
            # use chat_completion instead of text_generation
            response = client.chat_completion(
                messages=messages,
                model=MODEL_ID,
                max_tokens=100,
                temperature=0.3
            )
            
            summary = response.choices[0].message.content.strip()
            return [summary]

        except Exception as e:
            error_msg = str(e)
            
            # error 503
            if "503" in error_msg or "loading" in error_msg.lower():
                print(f"   ⏳ Model loading... (Attempt {attempt+1}/3)")
                time.sleep(15)
                continue
            
            # 404/400 (Model compatibility issues)
            if "404" in error_msg:
                 print(f"   ❌ Error 404: Model unavailable.")
                 return ["Model not found."]

            print(f"   ⚠️ Error: {e}")
            return ["API Error"]

    return ["Server busy, try again."]

if __name__ == "__main__":
    code = "def add(a,b): return a+b"
    print(f"\nResult: {infer_semantic_text(code)}")