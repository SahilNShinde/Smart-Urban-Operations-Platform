from __future__ import annotations

from typing import List, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy.orm import Session

from app.database import get_db
from app.models import Hospital
from app.schemas import (
    DashboardSnapshot,
    HospitalBedUpdateRequest,
    HospitalOut,
    HospitalOverviewStats,
    HospitalRankingResponse,
    HospitalRankRequest,
    HospitalRegisterRequest,
)
from app.services.demo_simulator import simulate_demo_tick
from app.services.hospital_service import (
    build_snapshot,
    get_overview_stats,
    hospital_to_out,
    list_hospitals,
    register_hospital,
    update_hospital_beds,
)
from app.services.ranking import rank_hospitals
from app.services.reservation_service import release_expired_reservations
from app.services.websocket_manager import ws_manager

router = APIRouter(prefix="/api/hospitals", tags=["Hospitals"])


@router.get("/overview", response_model=HospitalOverviewStats)
def read_overview(db: Session = Depends(get_db)) -> HospitalOverviewStats:
    release_expired_reservations(db)
    return get_overview_stats(db)


@router.get("/snapshot", response_model=DashboardSnapshot)
def read_snapshot(db: Session = Depends(get_db)) -> DashboardSnapshot:
    release_expired_reservations(db)
    return build_snapshot(db)


@router.get("", response_model=List[HospitalOut])
def get_hospitals(
    search: Optional[str] = Query(default=None),
    emergency_status: Optional[str] = Query(default=None),
    readiness_status: Optional[str] = Query(default=None),
    db: Session = Depends(get_db),
) -> List[HospitalOut]:
    release_expired_reservations(db)
    return list_hospitals(
        db,
        search=search,
        emergency_status=emergency_status,
        readiness_status=readiness_status,
    )


@router.post("", response_model=HospitalOut, status_code=status.HTTP_201_CREATED)
@router.post("/register", response_model=HospitalOut, status_code=status.HTTP_201_CREATED)
async def register_new_hospital(
    payload: HospitalRegisterRequest, db: Session = Depends(get_db)
) -> HospitalOut:
    created = register_hospital(db, payload)
    snapshot = build_snapshot(db)
    await ws_manager.broadcast(
        "hospital_registered",
        {
            "hospital": created.model_dump(mode="json"),
            "snapshot": snapshot.model_dump(mode="json"),
        },
    )
    return created


@router.post("/rank", response_model=HospitalRankingResponse)
def post_rank_hospitals(
    payload: HospitalRankRequest, db: Session = Depends(get_db)
) -> HospitalRankingResponse:
    release_expired_reservations(db)
    return rank_hospitals(db, payload)


@router.get("/rank", response_model=HospitalRankingResponse)
def get_rank_hospitals(
    latitude: float = Query(..., ge=-90.0, le=90.0),
    longitude: float = Query(..., ge=-180.0, le=180.0),
    required_specialization: str = Query(default="General Emergency"),
    requires_icu: bool = Query(default=False),
    max_distance_km: float = Query(default=50.0, ge=1.0, le=500.0),
    traffic_speed_kmh: float = Query(default=24.0, ge=5.0, le=120.0),
    limit: int = Query(default=10, ge=1, le=50),
    db: Session = Depends(get_db),
) -> HospitalRankingResponse:
    release_expired_reservations(db)
    return rank_hospitals(
        db,
        HospitalRankRequest(
            latitude=latitude,
            longitude=longitude,
            required_specialization=required_specialization,
            requires_icu=requires_icu,
            max_distance_km=max_distance_km,
            traffic_speed_kmh=traffic_speed_kmh,
            limit=limit,
        ),
    )


@router.post("/simulate-tick")
async def trigger_demo_tick(db: Session = Depends(get_db)) -> dict:
    result = simulate_demo_tick(db)
    if result is None:
        return {"status": "skipped", "demo_mode": False}
    await ws_manager.broadcast("demo_telemetry_tick", result)
    return {"status": "ok", "demo_mode": True, "hospital_id": result["simulated_hospital_id"]}


@router.get("/{hospital_id}", response_model=HospitalOut)
def get_hospital_detail(
    hospital_id: str, db: Session = Depends(get_db)
) -> HospitalOut:
    hospital = db.query(Hospital).filter(Hospital.hospital_id == hospital_id).first()
    if hospital is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Hospital '{hospital_id}' not found.",
        )
    return hospital_to_out(hospital)


@router.patch("/{hospital_id}/beds", response_model=HospitalOut)
async def patch_hospital_beds(
    hospital_id: str,
    payload: HospitalBedUpdateRequest,
    db: Session = Depends(get_db),
) -> HospitalOut:
    updated = update_hospital_beds(db, hospital_id, payload)
    snapshot = build_snapshot(db)
    await ws_manager.broadcast(
        "bed_update",
        {
            "hospital": updated.model_dump(mode="json"),
            "snapshot": snapshot.model_dump(mode="json"),
        },
    )
    return updated
