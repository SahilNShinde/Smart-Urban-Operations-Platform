from __future__ import annotations

from typing import List

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy.orm import Session

from app.database import get_db
from app.models import Ambulance, EmergencyRequest, Hospital, Reservation
from app.schemas import (
    AmbulanceOut,
    EmergencyCreateRequest,
    EmergencyRequestOut,
    HospitalRankingResponse,
    HospitalRankRequest,
)
from app.services.hospital_service import build_snapshot
from app.services.ranking import rank_hospitals
from app.services.reservation_service import (
    create_emergency_request,
    list_emergencies,
    release_expired_reservations,
)
from app.services.websocket_manager import ws_manager

router = APIRouter(prefix="/api", tags=["Emergencies & Ambulances"])


@router.get("/emergencies", response_model=List[EmergencyRequestOut])
def get_emergencies(db: Session = Depends(get_db)) -> List[EmergencyRequestOut]:
    release_expired_reservations(db)
    return list_emergencies(db)


@router.post(
    "/emergencies",
    response_model=EmergencyRequestOut,
    status_code=status.HTTP_201_CREATED,
)
async def post_emergency(
    payload: EmergencyCreateRequest, db: Session = Depends(get_db)
) -> EmergencyRequestOut:
    created = create_emergency_request(db, payload)
    snapshot = build_snapshot(db)
    await ws_manager.broadcast(
        "emergency_request_created",
        {
            "emergency": created.model_dump(mode="json"),
            "snapshot": snapshot.model_dump(mode="json"),
        },
    )
    return created


@router.get("/emergencies/{request_id}/nearest", response_model=HospitalRankingResponse)
def find_nearest_suitable_hospitals(
    request_id: str,
    max_distance_km: float = Query(default=50.0, ge=1.0, le=500.0),
    limit: int = Query(default=10, ge=1, le=50),
    db: Session = Depends(get_db),
) -> HospitalRankingResponse:
    release_expired_reservations(db)
    emg = (
        db.query(EmergencyRequest)
        .filter(EmergencyRequest.request_id == request_id)
        .first()
    )
    if emg is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Emergency request '{request_id}' not found.",
        )
    return rank_hospitals(
        db,
        HospitalRankRequest(
            latitude=emg.patient_latitude,
            longitude=emg.patient_longitude,
            required_specialization=emg.required_specialization,
            requires_icu=emg.requires_icu,
            max_distance_km=max_distance_km,
            limit=limit,
        ),
    )


@router.get("/ambulances", response_model=List[AmbulanceOut])
def get_ambulances(db: Session = Depends(get_db)) -> List[AmbulanceOut]:
    release_expired_reservations(db)
    hospitals = {h.hospital_id: h.name for h in db.query(Hospital).all()}
    confirmed_by_req = {
        r.request_id: r
        for r in db.query(Reservation).filter(Reservation.status == "CONFIRMED").all()
    }
    rows = db.query(Ambulance).order_by(Ambulance.ambulance_id.asc()).all()
    result: List[AmbulanceOut] = []
    for a in rows:
        conf = confirmed_by_req.get(a.active_request_id or "")
        result.append(
            AmbulanceOut(
                ambulance_id=a.ambulance_id,
                call_sign=a.call_sign,
                latitude=a.latitude,
                longitude=a.longitude,
                status=a.status,
                target_hospital_id=a.target_hospital_id,
                target_hospital_name=hospitals.get(a.target_hospital_id or ""),
                active_request_id=a.active_request_id,
                eta_minutes=a.eta_minutes,
                reservation_confirmed=conf is not None,
                confirmed_bed_code=conf.bed_code if conf else None,
                updated_at=a.updated_at,
            )
        )
    return result
