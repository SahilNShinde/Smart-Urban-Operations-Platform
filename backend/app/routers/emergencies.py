from __future__ import annotations

from typing import List

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy.orm import Session
from starlette.concurrency import run_in_threadpool

from app.database import db_runtime, get_db
from app.models import Ambulance, EmergencyRequest, Hospital, Reservation, make_wkt_point, utcnow
from app.schemas import (
    AmbulanceLocationUpdate,
    AmbulanceOut,
    EmergencyCreateRequest,
    EmergencyRequestOut,
    HospitalRankingResponse,
    HospitalRankRequest,
)
from app.services.hospital_service import build_snapshot
from app.services.mapbox import hospital_directions
from app.services.ranking import rank_hospitals
from app.services.reservation_service import (
    confirmed_hold_until,
    ensure_utc,
    create_emergency_request,
    list_emergencies,
    release_expired_reservations,
)
from app.services.websocket_manager import ws_manager

router = APIRouter(prefix="/api", tags=["Emergencies & Ambulances"])


@router.post("/ambulance/recommend-hospital", response_model=HospitalRankingResponse)
def recommend_hospital(payload: HospitalRankRequest, db: Session = Depends(get_db)):
    release_expired_reservations(db)
    return rank_hospitals(db, payload)


@router.get("/ambulance/route/{hospital_id}")
def preview_ambulance_route(
    hospital_id: str,
    latitude: float = Query(ge=-90, le=90),
    longitude: float = Query(ge=-180, le=180),
    db: Session = Depends(get_db),
):
    hospital = db.get(Hospital, hospital_id)
    if hospital is None:
        raise HTTPException(404, "Hospital not found.")
    route = hospital_directions(latitude, longitude, hospital)
    if route is None:
        raise HTTPException(503, "Mapbox Directions is unavailable.")
    return route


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


@router.patch("/ambulances/{ambulance_id}/location")
async def update_ambulance_location(
    ambulance_id: str, payload: AmbulanceLocationUpdate, db: Session = Depends(get_db)
):
    received_at = utcnow()
    release_expired_reservations(db)
    target = (
        db.query(Reservation.reservation_id, Hospital)
        .join(Hospital, Hospital.hospital_id == Reservation.hospital_id)
        .filter(
            Reservation.ambulance_id == ambulance_id,
            Reservation.request_id == payload.request_id,
            Reservation.status == "CONFIRMED",
        )
        .first()
    )
    route = None
    if target is not None:
        reservation_id, hospital = target
        db.expunge(hospital)
        db.rollback()
        route = await run_in_threadpool(
            hospital_directions, payload.latitude, payload.longitude, hospital
        )

    with db_runtime.write_lock:
        holds = db.query(Reservation).filter_by(
            ambulance_id=ambulance_id, request_id=payload.request_id, status="CONFIRMED"
        )
        if db_runtime.is_postgres:
            holds = holds.with_for_update()
        hold = holds.first()
        query = db.query(Ambulance).filter(Ambulance.ambulance_id == ambulance_id)
        if db_runtime.is_postgres:
            query = query.with_for_update()
        ambulance = query.first()
        if ambulance is None:
            raise HTTPException(404, "Ambulance not found.")
        now = utcnow()
        if (target is None or hold is None or hold.reservation_id != reservation_id
                or ensure_utc(hold.expires_at) <= now or ambulance.status != "EN_ROUTE"
                or ambulance.active_request_id != payload.request_id):
            raise HTTPException(409, "GPS update requires the current confirmed trip.")
        if ensure_utc(ambulance.updated_at) > received_at:
            raise HTTPException(409, "A newer ambulance update was already saved.")
        ambulance.latitude = payload.latitude
        ambulance.longitude = payload.longitude
        ambulance.location = make_wkt_point(payload.longitude, payload.latitude)
        remaining_eta = route["eta_minutes"] if route else payload.eta_minutes
        if remaining_eta is not None:
            projected_deadline = confirmed_hold_until(now, remaining_eta)
            if projected_deadline > ensure_utc(hold.expires_at):
                hold.expires_at = projected_deadline
                hold.updated_at = now
            ambulance.eta_minutes = remaining_eta
        ambulance.updated_at = now
        db.commit()
    snapshot = build_snapshot(db)
    await ws_manager.broadcast("ambulance_location_updated", {
        "ambulance_id": ambulance_id, "snapshot": snapshot.model_dump(mode="json"),
    })
    return {
        "ambulance_id": ambulance_id,
        "request_id": payload.request_id,
        "eta_minutes": ambulance.eta_minutes,
        "eta_source": "Mapbox Directions" if route else ("GPS client" if remaining_eta is not None else None),
        "expires_at": ensure_utc(hold.expires_at),
    }
