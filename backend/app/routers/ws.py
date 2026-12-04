from __future__ import annotations

from fastapi import APIRouter, WebSocket, WebSocketDisconnect

from app.database import session_scope
from app.services.hospital_service import build_snapshot
from app.services.reservation_service import release_expired_reservations
from app.services.websocket_manager import ws_manager

router = APIRouter(tags=["WebSocket"])


@router.websocket("/ws/hospitals")
async def hospitals_websocket(websocket: WebSocket) -> None:
    await ws_manager.connect(websocket)
    try:
        with session_scope() as db:
            release_expired_reservations(db)
            snapshot = build_snapshot(db)
        await websocket.send_json(
            {
                "event": "snapshot",
                "data": {"snapshot": snapshot.model_dump(mode="json")},
            }
        )

        while True:
            msg = await websocket.receive_text()
            if msg == "ping":
                await websocket.send_json({"event": "pong", "data": {}})
            elif msg == "refresh":
                with session_scope() as db:
                    release_expired_reservations(db)
                    snapshot = build_snapshot(db)
                await websocket.send_json(
                    {
                        "event": "snapshot",
                        "data": {"snapshot": snapshot.model_dump(mode="json")},
                    }
                )
    except WebSocketDisconnect:
        await ws_manager.disconnect(websocket)
    except Exception:
        await ws_manager.disconnect(websocket)
