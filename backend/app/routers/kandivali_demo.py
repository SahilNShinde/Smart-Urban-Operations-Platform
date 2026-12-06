"""Shared replay for the demo dashboard. No hospital tables are modified."""
from __future__ import annotations

import asyncio
import json
import time
from typing import Literal

from fastapi import APIRouter, HTTPException
from fastapi.responses import StreamingResponse
from pydantic import BaseModel

from app.config import get_settings
from app.database import db_runtime

router = APIRouter(prefix="/api/demo/kandivali", tags=["Kandivali demo"])
_durations_ms = {"normal": 16 * 60_000, "fast": 10_000}
_changed = asyncio.Condition()
_run: dict | None = None
_revision = 0


class StartRequest(BaseModel):
    mode: Literal["normal", "fast"]


def _check_demo_mode() -> None:
    if get_settings().PRODUCTION or not db_runtime.demo_mode:
        raise HTTPException(status_code=404, detail="Kandivali replay is available in demo mode.")


def _now_ms() -> int:
    return time.time_ns() // 1_000_000


def _snapshot() -> dict:
    now = _now_ms()
    run = None
    if _run is not None:
        arrived = now >= _run["endsAt"]
        run = {
            **_run,
            "patientStatus": "arrived" if arrived else "en_route",
            "bedStatus": "occupied" if arrived else "reserved",
        }
    return {"run": run, "serverTime": now, "revision": _revision}


@router.post("")
async def start_demo(payload: StartRequest) -> dict:
    global _run, _revision
    _check_demo_mode()
    async with _changed:
        now = _now_ms()
        if _run is None or now >= _run["endsAt"]:
            _run = {"mode": payload.mode, "startedAt": now, "endsAt": now + _durations_ms[payload.mode]}
            _revision += 1
            _changed.notify_all()
        return _snapshot()


@router.delete("")
async def reset_demo() -> dict:
    global _run, _revision
    _check_demo_mode()
    async with _changed:
        _run = None
        _revision += 1
        _changed.notify_all()
        return _snapshot()


@router.get("/events")
async def demo_events() -> StreamingResponse:
    _check_demo_mode()

    async def stream():
        while True:
            async with _changed:
                snapshot = _snapshot()
            yield f"data: {json.dumps(snapshot)}\n\n"

            # Wake on start/reset, arrival, or a heartbeat for proxies and late readers.
            run = snapshot["run"]
            timeout = 15.0
            if run and run["patientStatus"] == "en_route":
                timeout = min(timeout, max(0, (run["endsAt"] - _now_ms()) / 1_000))
            async with _changed:
                try:
                    await asyncio.wait_for(
                        _changed.wait_for(lambda: _revision != snapshot["revision"]),
                        timeout=timeout,
                    )
                except TimeoutError:
                    pass

    return StreamingResponse(stream(), media_type="text/event-stream", headers={"X-Accel-Buffering": "no"})
