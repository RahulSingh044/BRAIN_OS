import json
import re
from app.core.config import settings

def structured_call(prompt: str, schema_hint: str) -> dict:
    from groq import Groq
    
    api_key = settings.GROQ_API_KEY
    if not api_key:
        return {}
        
    client = Groq(api_key=api_key)
    sys_prompt = "Respond ONLY with valid JSON. Do not include markdown fences, comments, or explanatory text. Match this schema: " + schema_hint
    
    try:
        completion = client.chat.completions.create(
            model="qwen/qwen3.8-27b",
            messages=[
                {"role": "system", "content": sys_prompt},
                {"role": "user", "content": prompt}
            ],
            temperature=0.0,
            response_format={"type": "json_object"}
        )
        content = completion.choices[0].message.content.strip()
    except Exception as e:
        print(f"Groq API error: {e}")
        return {}
        
    if not content:
        return {}

    try:
        return json.loads(content)
    except json.JSONDecodeError:
        match = re.search(r"```(?:json)?\s*(.*?)\s*```", content, re.DOTALL)
        if match:
            content = match.group(1).strip()

    try:
        return json.loads(content)
    except json.JSONDecodeError:
        start = content.find("{")
        end = content.rfind("}")
        if start == -1 or end == -1 or start >= end:
            return {}

    try:
        return json.loads(content[start:end + 1])
    except json.JSONDecodeError:
        return {}


def generate_chat_title(message: str) -> str:
    from groq import Groq
    from app.core.config import settings
    api_key = settings.GROQ_API_KEY
    if not api_key:
        return "New Chat"
    client = Groq(api_key=api_key)
    sys_prompt = "You are a helpful assistant. Generate a short, 3-5 word title for a chat session that starts with the following message. Do not include quotes or punctuation. Just return the title."
    try:
        completion = client.chat.completions.create(
            model="qwen/qwen3.8-27b",
            messages=[
                {"role": "system", "content": sys_prompt},
                {"role": "user", "content": message}
            ],
            temperature=0.7,
            max_tokens=15,
        )
        title = completion.choices[0].message.content.strip()
        title = title.replace('"', '').replace("'", "")
        return title if title else "New Chat"
    except Exception as e:
        print(f"Groq API error generating title: {e}")
        return "New Chat"
