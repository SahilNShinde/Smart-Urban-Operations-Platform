"""Server-side Google Gemini client & rate limiter for SUOP Operations Assistant."""
from __future__ import annotations

import json
import logging
import os
import threading
import time
from collections import defaultdict, deque
from typing import Any, Deque, Dict, List, Optional, Tuple

import httpx

from app.config import get_settings

logger = logging.getLogger("suop.gemini")

GEMINI_API_BASE = "https://generativelanguage.googleapis.com/v1beta/models"

SYSTEM_INSTRUCTION = (
    "You are the Smart Urban Operations Platform (SUOP) AI Assistant for Mumbai "
    "(Bandra to Borivali corridor). "
    "Answer operator questions clearly, concisely, and in plain language using ONLY "
    "the real-time telemetry JSON provided in the prompt context. "
    "Never invent hospital bed counts, ETAs, rainfall readings, or flood levels that are "
    "not present in the live telemetry JSON. "
    "If data from a subsystem is marked stale or unavailable, mention that clearly. "
    "Keep answers focused on actionable Mumbai emergency, hospital, flood, traffic, "
    "and rainfall simulation guidance (2-5 short sentences or concise bullet points)."
)


class SlidingWindowRateLimiter:
    """Thread-safe per-client sliding-window rate limiter to protect Gemini quota."""

    def __init__(self, max_requests: int = 20, window_seconds: float = 60.0) -> None:
        self._max_requests = max_requests
        self._window = window_seconds
        self._lock = threading.Lock()
        self._buckets: Dict[str, Deque[float]] = defaultdict(deque)

    def allow(self, client_key: str) -> bool:
        now = time.monotonic()
        cutoff = now - self._window
        with self._lock:
            bucket = self._buckets[client_key]
            while bucket and bucket[0] < cutoff:
                bucket.popleft()
            if len(bucket) >= self._max_requests:
                return False
            bucket.append(now)
            return True


assistant_rate_limiter = SlidingWindowRateLimiter(max_requests=20, window_seconds=60.0)


def is_gemini_configured() -> bool:
    """Returns whether a server-side Gemini API key is configured (never exposes the key)."""
    return bool(get_settings().GEMINI_API_KEY)


def generate_gemini_reply(
    query: str,
    live_context: Dict[str, Any],
    history: Optional[List[Dict[str, str]]] = None,
) -> Tuple[Optional[str], Optional[str]]:
    """
    Calls Google Gemini REST API using x-goog-api-key header (never query string).
    Returns (reply_text, model_used) or (None, None) when unavailable or in unit tests.
    """
    if os.getenv("PYTEST_CURRENT_TEST"):
        return None, None

    settings = get_settings()
    api_key = settings.GEMINI_API_KEY
    if not api_key:
        return None, None

    primary_model = settings.GEMINI_MODEL or "gemini-flash-latest"
    candidate_models = list(dict.fromkeys([primary_model, "gemini-flash-latest", "gemini-3.8-flash"]))

    contents: List[Dict[str, Any]] = []
    for turn in (history or [])[-6:]:
        role = "model" if turn.get("role") == "assistant" else "user"
        text = str(turn.get("text") or "").strip()
        if text:
            contents.append({"role": role, "parts": [{"text": text[:600]}]})

    context_blob = json.dumps(live_context, ensure_ascii=False, default=str)
    user_prompt = (
        f"LIVE CITY TELEMETRY CONTEXT (JSON):\n{context_blob}\n\n"
        f"OPERATOR QUESTION:\n{query.strip()}"
    )
    contents.append({"role": "user", "parts": [{"text": user_prompt}]})

    payload = {
        "system_instruction": {"parts": [{"text": SYSTEM_INSTRUCTION}]},
        "contents": contents,
        "generationConfig": {
            "temperature": 0.25,
            "maxOutputTokens": 450,
        },
    }

    headers = {
        "Content-Type": "application/json",
        "x-goog-api-key": api_key,
    }

    for model_name in candidate_models:
        url = f"{GEMINI_API_BASE}/{model_name}:generateContent"
        try:
            resp = httpx.post(url, headers=headers, json=payload, timeout=12.0)
            if resp.status_code == 200:
                data = resp.json()
                candidates = data.get("candidates") or []
                if candidates:
                    parts = candidates[0].get("content", {}).get("parts") or []
                    text = "".join(str(p.get("text", "")) for p in parts).strip()
                    if text:
                        return text, model_name
            elif resp.status_code in (401, 403):
                logger.warning("Gemini authentication rejected (%d)", resp.status_code)
                break
            else:
                logger.info("Gemini model %s returned status %d", model_name, resp.status_code)
        except Exception as exc:
            logger.warning("Gemini request failed for %s: %s", model_name, type(exc).__name__)

    return None, None
