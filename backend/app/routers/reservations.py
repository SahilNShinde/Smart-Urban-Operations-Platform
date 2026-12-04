from __future__ import annotations

from typing import List, Optional

from fastapi import APIRouter, Body, Depends, status
from sqlalchemy.orm import Session

from app.database import get_db
from app.schemas import (
    ReservationCreateRequest,
    ReservationDecisionRequest,
    ReservationOut,
)
from app.services.hospital_service import build_snapshot
from app.services.reservation_service import (
    accept_reservation,
    cancel_reservation,
    checkin_reservation,
    create_reservation_request,
    list_reservations,
    reject_reservation,
    release_expired_reservations,
)
from app.services.websocket_manager import ws_manager

router = APIRouter(prefix="/api/reservations", tags=["Reservations"])


@router.get("", response_model=List[ReservationOut])
def get_reservations(db: Session = Depends(get_db)) -> List[ReservationOut]:
    release_expired_reservations(db)
    return list_reservations(db)


@router.post("", response_model=ReservationOut, status_code=status.HTTP_201_CREATED)
async def request_reservation(
    payload: ReservationCreateRequest, db: Session = Depends(get_db)
) -> ReservationOut:
    created = create_reservation_request(db, payload)
    snapshot = build_snapshot(db)
    await ws_manager.broadcast(
        "reservation_requested",
        {
            "reservation": created.model_dump(mode="json"),
            "snapshot": snapshot.model_dump(mode="json"),
        },
    )
    return created


@router.post("/{reservation_id}/accept", response_model=ReservationOut)
async def operator_accept_reservation(
    reservation_id: str, db: Session = Depends(get_db)
) -> ReservationOut:
    confirmed = accept_reservation(db, reservation_id)
    snapshot = build_snapshot(db)
    await ws_manager.broadcast(
        "reservation_confirmed",
        {
            "reservation": confirmed.model_dump(mode="json"),
            "ambulance_notification": {
                "ambulance_id": confirmed.ambulance_id,
                "hospital_id": confirmed.hospital_id,
                "hospital_name": confirmed.hospital_name,
                "bed_code": confirmed.bed_code,
                "eta_minutes": confirmed.eta_minutes,
                "message": (
                    f"CONFIRMED: Bed {confirmed.bed_code} reserved at {confirmed.hospital_name}."
                ),
            },
            "snapshot": snapshot.model_dump(mode="json"),
        },
    )
    return confirmed


@router.post("/{reservation_id}/reject", response_model=ReservationOut)
async def operator_reject_reservation(
    reservation_id: str,
    payload: Optional[ReservationDecisionRequest] = Body(default=None),
    db: Session = Depends(get_db),
) -> ReservationOut:
    rejected = reject_reservation(
        db, reservation_id, payload.reason if payload else None
    )
    snapshot = build_snapshot(db)
    await ws_manager.broadcast(
        "reservation_rejected",
        {
            "reservation": rejected.model_dump(mode="json"),
            "snapshot": snapshot.model_dump(mode="json"),
        },
    )
    return rejected


@router.post("/{reservation_id}/cancel", response_model=ReservationOut)
async def dispatcher_cancel_reservation(
    reservation_id: str,
    payload: Optional[ReservationDecisionRequest] = Body(default=None),
    db: Session = Depends(get_db),
) -> ReservationOut:
    cancelled = cancel_reservation(
        db, reservation_id, payload.reason if payload else None
    )
    snapshot = build_snapshot(db)
    await ws_manager.broadcast(
        "reservation_cancelled",
        {
            "reservation": cancelled.model_dump(mode="json"),
            "snapshot": snapshot.model_dump(mode="json"),
        },
    )
    return cancelled


@router.post("/{reservation_id}/checkin", response_model=ReservationOut)
async def ambulance_checkin_reservation(
    reservation_id: str, db: Session = Depends(get_db)
) -> ReservationOut:
    completed = checkin_reservation(db, reservation_id)
    snapshot = build_snapshot(db)
    await ws_manager.broadcast(
        "reservation_completed",
        {
            "reservation": completed.model_dump(mode="json"),
            "snapshot": snapshot.model_dump(mode="json"),
        },
    )
    return completed


@router.post("/release-expired", response_model=List[ReservationOut])
async def manual_release_expired(db: Session = Depends(get_db)) -> List[ReservationOut]:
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
    return released
