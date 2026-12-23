"""Groq-backed helpers for structured JSON responses and chat titles."""

import json
import re
from app.core.config import settings


def structured_call(prompt: str, schema_hint: str) -> dict:
    """Ask the LLM to return a JSON object matching the provided schema hint."""
    # Import Groq locally to keep this optional dependency out of startup paths.
    from groq import Groq

    api_key = settings.GROQ_API_KEY
    if not api_key:
        return {}

    client = Groq(api_key=api_key)
    # The system prompt forces JSON-only output and supplies the expected shape.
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
        # Strip surrounding whitespace before attempting JSON parsing.
        content = completion.choices[0].message.content.strip()
    except Exception as e:
        print(f"Groq API error: {e}")
        return {}

    if not content:
        return {}

    try:
        return json.loads(content)
    except json.JSONDecodeError:
        # Handle models that still wrap valid JSON in a Markdown code fence.
        match = re.search(r"```(?:json)?\s*(.*?)\s*```", content, re.DOTALL)
        if match:
            content = match.group(1).strip()

    try:
        return json.loads(content)
    except json.JSONDecodeError:
        # If extra text surrounds the JSON, extract the outermost object.
        start = content.find("{")
        end = content.rfind("}")
        if start == -1 or end == -1 or start >= end:
            return {}

    try:
        return json.loads(content[start:end + 1])
    except json.JSONDecodeError:
        # Invalid or unparseable model output is treated as an empty result.
        return {}


def generate_chat_title(message: str) -> str:
    """Generate a short title for a chat using the opening message."""
    # Import Groq and settings locally to avoid loading API dependencies eagerly.
    from groq import Groq
    from app.core.config import settings
    api_key = settings.GROQ_API_KEY
    if not api_key:
        return "New Chat"
    client = Groq(api_key=api_key)
    # Limit the response to a concise title and disallow formatting characters.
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
        # Remove quote characters that could make the title appear as a quotation.
        title = title.replace('"', '').replace("'", "")
        return title if title else "New Chat"
    except Exception as e:
        print(f"Groq API error generating title: {e}")
        return "New Chat"
