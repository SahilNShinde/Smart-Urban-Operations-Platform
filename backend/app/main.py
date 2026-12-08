from __future__ import annotations

import asyncio
import logging
from contextlib import asynccontextmanager
from typing import AsyncGenerator

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.access import OperationsAccess
from app.routers import assistant
from app.config import get_settings
from app.database import db_runtime, session_scope
from app.routers import emergencies, hospitals, kandivali_demo, platform, reservations, simulation, traffic, ws
from app.seed import seed_initial_data
from app.services.demo_simulator import simulate_demo_tick
from app.services.hospital_service import build_snapshot
from app.services.rainsafe_bridge import get_rainsafe_fastapi_app
from app.services.reservation_service import release_expired_reservations
from app.services.websocket_manager import ws_manager

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
)
logger = logging.getLogger("suop.main")


async def _background_expiry_and_demo_loop() -> None:
    settings = get_settings()
    tick_counter = 0
    while True:
        try:
            await asyncio.sleep(5)
            tick_counter += 5
            with session_scope() as db:
                released = release_expired_reservations(db)
                if released:
                    snapshot = build_snapshot(db)
                    await ws_manager.broadcast(
                        "reservation_expired",
                        {
                            "released": [r.model_dump(mode="json") for r in released],
                            "snapshot": snapshot.model_dump(mode="json"),
                        },
                    )

                if db_runtime.demo_mode and tick_counter >= settings.DEMO_TICK_SECONDS:
                    tick_counter = 0
                    result = simulate_demo_tick(db)
                    if result is not None:
                        await ws_manager.broadcast("demo_telemetry_tick", result)
        except asyncio.CancelledError:
            break
        except Exception as exc:
            logger.exception("Background loop error: %s", exc)


@asynccontextmanager
async def lifespan(_app: FastAPI) -> AsyncGenerator[None, None]:
    db_runtime.init()
    db_runtime.create_tables()
    if db_runtime.demo_mode:
        with session_scope() as db:
            seed_initial_data(db)

    task = asyncio.create_task(_background_expiry_and_demo_loop())
    logger.info(
        "Hospital Management API ready | backend=%s | demo_mode=%s",
        "postgresql+postgis" if db_runtime.is_postgis else "sqlite-demo-fallback",
        db_runtime.demo_mode,
    )
    try:
        yield
    finally:
        task.cancel()
        try:
            await task
        except asyncio.CancelledError:
            pass


def create_app() -> FastAPI:
    settings = get_settings()
    app = FastAPI(
        title="Smart Urban Operations Platform - Hospital Management API",
        version="1.0.0",
        description=(
            "FastAPI + PostgreSQL/PostGIS + WebSocket service for Hospital Registration, "
            "Real-Time Bed Availability, Emergency Room Reservation, and Hospital Ranking."
        ),
        lifespan=lifespan,
        docs_url=None if settings.PRODUCTION else "/docs",
        redoc_url=None if settings.PRODUCTION else "/redoc",
        openapi_url=None if settings.PRODUCTION else "/openapi.json",
    )

    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.CORS_ORIGINS,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    app.add_middleware(OperationsAccess)
    app.include_router(assistant.router)
    app.include_router(traffic.router)
    app.include_router(simulation.router)
    app.include_router(platform.router)
    app.include_router(hospitals.router)
    app.include_router(kandivali_demo.router)
    app.include_router(emergencies.router)
    app.include_router(reservations.router)
    app.include_router(ws.router)

    rainsafe_app = get_rainsafe_fastapi_app()
    if rainsafe_app is not None:
        app.mount("/api/flood", rainsafe_app)
        logger.info("Mounted Mumbai_RainSafe_API at /api/flood")

    @app.get("/")
    def root() -> dict:
        return {
            "service": "Smart Urban Operations Platform - Operations API",
            "status": "running",
            "docs": "/docs",
            "health": "/health",
            "snapshot": "/api/hospitals/snapshot",
            "websocket": "/ws/hospitals",
            "platform_status": "/api/platform/status",
            "assistant": "/api/assistant/query",
            "rainsafe_api": "/api/flood" if rainsafe_app is not None else None,
        }

    @app.get("/health")
    def health_check() -> dict:
        return {
            "status": "ok",
            "storage_backend": (
                "postgresql+postgis" if db_runtime.is_postgis else "sqlite-demo-fallback"
            ),
            "postgis_enabled": db_runtime.is_postgis,
            "demo_mode": db_runtime.demo_mode,
            "demo_reason": db_runtime.demo_reason,
            "rainsafe_mounted": rainsafe_app is not None,
        }

    return app


app = create_app()
