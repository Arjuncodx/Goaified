"""Language models through one OpenAI-style client: Gemini, then Groq, then a local Ollama model.

With no provider (or when all fail) callers get None and use the built-in offline path.
"""
import asyncio
import json
import logging
import time
from typing import TypeVar

import httpx
from pydantic import BaseModel, ValidationError

from .config import settings

log = logging.getLogger("staffdesk.llm")
T = TypeVar("T", bound=BaseModel)
_cooldown: dict[str, float] = {}


def providers() -> list[tuple[str, str, str, str]]:
    s, out = settings(), []
    if s.gemini_api_key:
        out.append(("gemini", "https://generativelanguage.googleapis.com/v1beta/openai", s.gemini_api_key, s.gemini_model))
    if s.groq_api_key:
        out.append(("groq", "https://api.groq.com/openai/v1", s.groq_api_key, s.groq_model))
    if s.ollama_base_url and s.ollama_model:
        out.append(("ollama", s.ollama_base_url.rstrip("/"), "ollama", s.ollama_model))
    return out


def _pause(e: Exception) -> float:
    """Seconds to leave a service alone: as long as it asks when busy, briefly when overloaded, longer when the key is refused."""
    r = getattr(e, "response", None)
    if r is None:
        return 15 if isinstance(e, httpx.HTTPError) else 0
    if r.status_code == 429:
        try:
            return min(60.0, max(1.0, float(r.headers.get("retry-after", 15))))
        except ValueError:
            return 15
    return 5 if r.status_code >= 500 else 300


async def ask(system: str, user: str, shape: type[T]) -> tuple[T | None, str]:
    schema = shape.model_json_schema()
    for name, base, key, model in providers():
        if _cooldown.get(name, 0) > time.monotonic():
            continue
        try:
            async with httpx.AsyncClient(timeout=60 if name == "ollama" else 12) as http:
                body = {
                    "model": model, "temperature": 0.1,
                    "messages": [{"role": "system", "content": f"{system}\nReply with JSON only, matching this schema:\n{json.dumps(schema)}"}, {"role": "user", "content": user}],
                    "response_format": {"type": "json_schema", "json_schema": {"name": shape.__name__, "schema": schema}}}
                for again in (True, False):
                    r = await http.post(f"{base}/chat/completions", headers={"Authorization": f"Bearer {key}"}, json=body)
                    if r.status_code < 500 or not again:
                        break
                    await asyncio.sleep(0.5)  # a brief overload often clears at once
            r.raise_for_status()
            text = r.json()["choices"][0]["message"]["content"].strip().removeprefix("```json").removesuffix("```")
            return shape.model_validate_json(text), f"{name}: {model}"
        except (httpx.HTTPError, ValidationError, KeyError, IndexError, ValueError, AttributeError) as e:
            # Never log the prompt or key; the type and status are enough to diagnose.
            log.warning("%s failed (%s %s); trying the next option", name, type(e).__name__, getattr(getattr(e, "response", None), "status_code", ""))
            _cooldown[name] = time.monotonic() + _pause(e)
    return None, "offline"
