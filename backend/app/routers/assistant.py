"""Operator-requested Gemini summary of aggregate operational counts."""
import os
import re
import threading
import time

import httpx
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from app.database import get_db
from app.services.hospital_service import get_overview_stats

router = APIRouter(prefix="/api/assistant", tags=["AI Assist"])
_lock = threading.Lock()
_next_request = 0.0


@router.post("/briefing")
def generate_briefing(db: Session = Depends(get_db)) -> dict:
    global _next_request
    key = os.getenv("GEMINI_API_KEY", "").strip()
    model = os.getenv("GEMINI_MODEL", "gemini-3.5-flash")
    if not key or not re.fullmatch(r"gemini-[a-z0-9.-]{1,64}", model):
        raise HTTPException(503, "Gemini is not configured.")
    with _lock:
        now = time.monotonic()
        if now < _next_request:
            raise HTTPException(429, "Please wait before requesting another briefing.")
        _next_request = now + 30
    stats = get_overview_stats(db)
    counts = {field: getattr(stats, field) for field in (
        "active_hospitals", "available_emergency_beds", "incoming_ambulances",
        "pending_reservations", "confirmed_reservations", "demo_mode",
    )}
    prompt = ("Summarize these operations counts in two short sentences. Identify demo data "
              "when applicable. Do not infer a destination, diagnosis or clinical action. " + str(counts))
    try:
        response = httpx.post(
            f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent",
            headers={"x-goog-api-key": key},
            json={"contents": [{"parts": [{"text": prompt}]}],
                  "generationConfig": {"maxOutputTokens": 4096}},
            timeout=15, follow_redirects=False,
        )
        response.raise_for_status()
        candidate = response.json()["candidates"][0]
        if candidate.get("finishReason") != "STOP":
            raise ValueError("Incomplete briefing")
        parts = candidate["content"]["parts"]
        summary = " ".join(part["text"] for part in parts if part.get("text") and not part.get("thought"))
        if not summary.strip():
            raise ValueError
    except (httpx.HTTPError, ValueError, IndexError, KeyError, TypeError):
        raise HTTPException(502, "Gemini could not generate a briefing. Operational data remains available.") from None
    return {"summary": summary, "model": model}

