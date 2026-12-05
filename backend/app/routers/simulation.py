"""Real-time What-If Rainfall Simulation API for Western Mumbai."""
from __future__ import annotations

from fastapi import APIRouter
from starlette.concurrency import run_in_threadpool

from app.services.flood_simulation import SimulationRunRequest, simulation_store
from app.services.websocket_manager import simulation_ws_manager

router = APIRouter(prefix="/api/simulation", tags=["Rainfall Simulation"])


@router.get("/state")
async def get_simulation_state() -> dict:
    return await run_in_threadpool(simulation_store.get_state)


@router.post("/run")
async def run_simulation(payload: SimulationRunRequest) -> dict:
    state = await run_in_threadpool(simulation_store.run, payload)
    await simulation_ws_manager.broadcast("simulation_updated", {"simulation": state})
    return state


@router.post("/reset")
async def reset_simulation() -> dict:
    state = await run_in_threadpool(simulation_store.reset)
    await simulation_ws_manager.broadcast("simulation_updated", {"simulation": state})
    return state


@router.get("/live-weather")
async def get_live_weather() -> dict:
    return await run_in_threadpool(simulation_store.get_live_weather)

