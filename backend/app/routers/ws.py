from __future__ import annotations

from fastapi import APIRouter, WebSocket, WebSocketDisconnect
from starlette.concurrency import run_in_threadpool

from app.config import get_settings
from app.database import session_scope
from app.services.flood_simulation import simulation_store
from app.services.hospital_service import build_snapshot
from app.services.reservation_service import release_expired_reservations
from app.services.websocket_manager import simulation_ws_manager, ws_manager

router = APIRouter(tags=["WebSocket"])


def _read_hospital_snapshot_dict() -> dict:
    with session_scope() as db:
        release_expired_reservations(db)
        snapshot = build_snapshot(db)
    return snapshot.model_dump(mode="json")


@router.websocket("/ws/hospitals")
async def hospitals_websocket(websocket: WebSocket) -> None:
    origin = websocket.headers.get("origin")
    if origin is not None and origin not in get_settings().CORS_ORIGINS:
        await websocket.close(code=1008)
        return

    await ws_manager.connect(websocket)
    try:
        snapshot_data = await run_in_threadpool(_read_hospital_snapshot_dict)
        await websocket.send_json(
            {
                "event": "snapshot",
                "data": {"snapshot": snapshot_data},
            }
        )

        while True:
            msg = await websocket.receive_text()
            if msg == "ping":
                await websocket.send_json({"event": "pong", "data": {}})
            elif msg == "refresh":
                snapshot_data = await run_in_threadpool(_read_hospital_snapshot_dict)
                await websocket.send_json(
                    {
                        "event": "snapshot",
                        "data": {"snapshot": snapshot_data},
                    }
                )
    except WebSocketDisconnect:
        await ws_manager.disconnect(websocket)
    except Exception:
        await ws_manager.disconnect(websocket)


@router.websocket("/ws/simulation")
async def simulation_websocket(websocket: WebSocket) -> None:
    origin = websocket.headers.get("origin")
    if origin is not None and origin not in get_settings().CORS_ORIGINS:
        await websocket.close(code=1008)
        return

    await simulation_ws_manager.connect(websocket)
    try:
        state = await run_in_threadpool(simulation_store.get_state)
        await websocket.send_json(
            {"event": "simulation_snapshot", "data": {"simulation": state}}
        )
        while True:
            msg = await websocket.receive_text()
            if msg == "ping":
                await websocket.send_json({"event": "pong", "data": {}})
            elif msg == "refresh":
                state = await run_in_threadpool(simulation_store.get_state)
                await websocket.send_json(
                    {"event": "simulation_snapshot", "data": {"simulation": state}}
                )
    except WebSocketDisconnect:
        await simulation_ws_manager.disconnect(websocket)
    except Exception:
        await simulation_ws_manager.disconnect(websocket)
