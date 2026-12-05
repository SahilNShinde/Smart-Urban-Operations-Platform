from __future__ import annotations

import asyncio
import logging
from typing import Any, Dict, List

from fastapi import WebSocket

logger = logging.getLogger("suop.ws")


class ConnectionManager:
    """Manages active WebSocket subscribers for real-time hospital & ambulance updates."""

    def __init__(self) -> None:
        self._connections: List[WebSocket] = []
        self._lock = asyncio.Lock()

    async def connect(self, websocket: WebSocket) -> None:
        await websocket.accept()
        async with self._lock:
            self._connections.append(websocket)
        logger.info("WebSocket connected. Total clients: %d", len(self._connections))

    async def disconnect(self, websocket: WebSocket) -> None:
        async with self._lock:
            if websocket in self._connections:
                self._connections.remove(websocket)
        logger.info("WebSocket disconnected. Total clients: %d", len(self._connections))

    async def broadcast(self, event_type: str, payload: Dict[str, Any]) -> None:
        message = {"event": event_type, "data": payload}
        async with self._lock:
            clients = list(self._connections)

        if not clients:
            return

        stale: List[WebSocket] = []
        for ws in clients:
            try:
                await ws.send_json(message)
            except Exception:
                stale.append(ws)

        if stale:
            async with self._lock:
                for ws in stale:
                    if ws in self._connections:
                        self._connections.remove(ws)


ws_manager = ConnectionManager()
simulation_ws_manager = ConnectionManager()
