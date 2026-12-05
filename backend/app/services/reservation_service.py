from __future__ import annotations

import uuid
from datetime import datetime, timedelta, timezone
from typing import List, Optional

from fastapi import HTTPException, status
from sqlalchemy.orm import Session

from app.config import get_settings
from app.database import db_runtime
from app.models import Ambulance, EmergencyRequest, Hospital, Reservation, make_wkt_point, utcnow
from app.schemas import (
    EmergencyCreateRequest,
    EmergencyRequestOut,
    HospitalRankRequest,
    ReservationCreateRequest,
    ReservationOut,
)
from app.services.hospital_service import recalculate_hospital_availability
from app.services.mapbox import hospital_directions
from app.services.ranking import rank_hospitals


def ensure_utc(dt: Optional[datetime]) -> Optional[datetime]:
    if dt is None:
        return None
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def _reservation_to_out(r: Reservation, hospital_name: str) -> ReservationOut:
    return ReservationOut(
        reservation_id=r.reservation_id,
        request_id=r.request_id,
        hospital_id=r.hospital_id,
        hospital_name=hospital_name,
        ambulance_id=r.ambulance_id,
        requires_icu=r.requires_icu,
        required_specialization=r.required_specialization,
        distance_km=r.distance_km,
        eta_minutes=r.eta_minutes,
        suitability_score=r.suitability_score,
        status=r.status,  # type: ignore[arg-type]
        bed_code=r.bed_code,
        rejection_reason=r.rejection_reason,
        ambulance_notified=r.ambulance_notified,
        # Crucial business invariant: only CONFIRMED reservations represent confirmed beds.
        bed_confirmed_for_dispatch=(r.status == "CONFIRMED"),
        expires_at=ensure_utc(r.expires_at) or utcnow(),
        confirmed_at=ensure_utc(r.confirmed_at),
        released_at=ensure_utc(r.released_at),
        created_at=ensure_utc(r.created_at) or utcnow(),
        updated_at=ensure_utc(r.updated_at) or utcnow(),
    )


def _emergency_to_out(
    e: EmergencyRequest,
    hospital_name: Optional[str],
    confirmed_bed_code: Optional[str],
) -> EmergencyRequestOut:
    return EmergencyRequestOut(
        request_id=e.request_id,
        ambulance_id=e.ambulance_id,
        patient_latitude=e.patient_latitude,
        patient_longitude=e.patient_longitude,
        severity=e.severity,
        required_specialization=e.required_specialization,
        requires_icu=e.requires_icu,
        patient_notes=e.patient_notes,
        status=e.status,
        assigned_hospital_id=e.assigned_hospital_id,
        assigned_hospital_name=hospital_name,
        confirmed_bed_code=confirmed_bed_code,
        created_at=ensure_utc(e.created_at) or utcnow(),
        updated_at=ensure_utc(e.updated_at) or utcnow(),
    )


def confirmed_hold_until(now: datetime, eta_minutes: float) -> datetime:
    """Reserve through projected arrival plus the configured handover allowance."""
    try:
        return now + timedelta(
            minutes=eta_minutes, seconds=get_settings().CONFIRMED_HOLD_TTL_SECONDS
        )
    except OverflowError as exc:
        raise HTTPException(422, "ETA exceeds the supported reservation date range.") from exc


def release_expired_reservations(db: Session) -> List[ReservationOut]:
    """Automatically expires stale PENDING and unfulfilled CONFIRMED holds and frees beds."""
    now = utcnow()
    released: List[ReservationOut] = []

    with db_runtime.write_lock:
        due = db.query(Reservation).filter(
            Reservation.status.in_(["PENDING", "CONFIRMED"]), Reservation.expires_at <= now
        )
        if db_runtime.is_postgres:
            due = due.with_for_update()
        active_rows = due.all()
        hosp_ids = {r.hospital_id for r in active_rows}
        hospitals = {
            h.hospital_id: h
            for h in db.query(Hospital).filter(Hospital.hospital_id.in_(hosp_ids)).all()
        } if hosp_ids else {}

        for res in active_rows:
            exp = ensure_utc(res.expires_at)
            if exp is None or exp > now:
                continue

            was_confirmed = res.status == "CONFIRMED"
            res.status = "EXPIRED"
            res.released_at = now
            res.updated_at = now

            hosp = hospitals.get(res.hospital_id)
            if was_confirmed and hosp is not None:
                hosp.reserved_emergency_beds = max(0, hosp.reserved_emergency_beds - 1)
                if res.requires_icu:
                    hosp.reserved_icu_beds = max(0, hosp.reserved_icu_beds - 1)
                recalculate_hospital_availability(hosp)

            emg = (
                db.query(EmergencyRequest)
                .filter(EmergencyRequest.request_id == res.request_id)
                .first()
            )
            if emg is not None and emg.status in ("PENDING_HOSPITAL", "CONFIRMED"):
                remaining_pending = (
                    db.query(Reservation)
                    .filter(
                        Reservation.request_id == emg.request_id,
                        Reservation.status == "PENDING",
                        Reservation.reservation_id != res.reservation_id,
                    )
                    .count()
                )
                if remaining_pending == 0:
                    emg.status = "SEARCHING"
                    emg.assigned_hospital_id = None
                    emg.updated_at = now

            if was_confirmed:
                amb = (
                    db.query(Ambulance)
                    .filter(Ambulance.ambulance_id == res.ambulance_id)
                    .first()
                )
                if amb is not None and amb.active_request_id == res.request_id:
                    amb.target_hospital_id = None
                    amb.status = "DISPATCHED"
                    amb.eta_minutes = None
                    amb.updated_at = now

            released.append(
                _reservation_to_out(res, hosp.name if hosp else res.hospital_id)
            )

        if released:
            db.commit()

    return released


def create_emergency_request(
    db: Session, payload: EmergencyCreateRequest
) -> EmergencyRequestOut:
    now = utcnow()
    with db_runtime.write_lock:
        req_id = f"EMG-{uuid.uuid4().hex[:8].upper()}"
        emg = EmergencyRequest(
            request_id=req_id,
            ambulance_id=payload.ambulance_id.strip(),
            patient_latitude=payload.patient_latitude,
            patient_longitude=payload.patient_longitude,
            location=make_wkt_point(payload.patient_longitude, payload.patient_latitude),
            severity=payload.severity,
            required_specialization=payload.required_specialization.strip(),
            requires_icu=payload.requires_icu,
            patient_notes=payload.patient_notes,
            status="SEARCHING",
            created_at=now,
            updated_at=now,
        )
        db.add(emg)

        amb = (
            db.query(Ambulance)
            .filter(Ambulance.ambulance_id == payload.ambulance_id.strip())
            .first()
        )
        if amb is None:
            amb = Ambulance(
                ambulance_id=payload.ambulance_id.strip(),
                call_sign=f"Unit-{payload.ambulance_id.strip()}",
                latitude=payload.patient_latitude,
                longitude=payload.patient_longitude,
                location=make_wkt_point(payload.patient_longitude, payload.patient_latitude),
                status="DISPATCHED",
                active_request_id=req_id,
                updated_at=now,
            )
            db.add(amb)
        else:
            if amb.active_request_id and amb.status in ("DISPATCHED", "EN_ROUTE"):
                raise HTTPException(409, "Ambulance already has an active incident.")
            amb.latitude = payload.patient_latitude
            amb.longitude = payload.patient_longitude
            amb.location = make_wkt_point(payload.patient_longitude, payload.patient_latitude)
            amb.status = "DISPATCHED"
            amb.active_request_id = req_id
            amb.target_hospital_id = None
            amb.eta_minutes = None
            amb.updated_at = now

        db.commit()
        db.refresh(emg)
        return _emergency_to_out(emg, None, None)


def list_emergencies(db: Session) -> List[EmergencyRequestOut]:
    rows = (
        db.query(EmergencyRequest)
        .order_by(EmergencyRequest.created_at.desc())
        .all()
    )
    hospitals = {h.hospital_id: h.name for h in db.query(Hospital).all()}
    confirmed_res = {
        r.request_id: r
        for r in db.query(Reservation).filter(Reservation.status == "CONFIRMED").all()
    }
    return [
        _emergency_to_out(
            e,
            hospitals.get(e.assigned_hospital_id or ""),
            confirmed_res[e.request_id].bed_code if e.request_id in confirmed_res else None,
        )
        for e in rows
    ]


def list_reservations(db: Session) -> List[ReservationOut]:
    rows = db.query(Reservation).order_by(Reservation.created_at.desc()).all()
    hospitals = {h.hospital_id: h.name for h in db.query(Hospital).all()}
    return [
        _reservation_to_out(r, hospitals.get(r.hospital_id, r.hospital_id))
        for r in rows
    ]


def create_reservation_request(
    db: Session, payload: ReservationCreateRequest
) -> ReservationOut:
    """Sends a PENDING reservation request to a hospital after verifying PostGIS/bed suitability."""
    settings = get_settings()
    release_expired_reservations(db)
    now = utcnow()

    with db_runtime.write_lock:
        emg = (
            db.query(EmergencyRequest)
            .filter(EmergencyRequest.request_id == payload.request_id)
            .first()
        )
        if emg is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"Emergency request '{payload.request_id}' not found.",
            )
        if emg.status in ("COMPLETED", "CANCELLED"):
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=f"Emergency request is already {emg.status}.",
            )

        existing_confirmed = (
            db.query(Reservation)
            .filter(
                Reservation.request_id == payload.request_id,
                Reservation.status == "CONFIRMED",
            )
            .first()
        )
        if existing_confirmed is not None:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="This emergency already has a CONFIRMED bed reservation.",
            )

        dup_pending = (
            db.query(Reservation)
            .filter(
                Reservation.request_id == payload.request_id,
                Reservation.hospital_id == payload.hospital_id,
                Reservation.status == "PENDING",
            )
            .first()
        )
        if dup_pending is not None:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="A pending reservation request already exists for this hospital.",
            )

        hospital = (
            db.query(Hospital).filter(Hospital.hospital_id == payload.hospital_id).first()
        )
        if hospital is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"Hospital '{payload.hospital_id}' not found.",
            )
        if hospital.emergency_status != "Active":
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Hospital emergency department is currently Inactive.",
            )
        if hospital.available_emergency_beds < 1 or hospital.available_beds < 1:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Hospital has no available emergency beds.",
            )
        if emg.requires_icu and hospital.available_icu_beds < 1:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Hospital has no available ICU beds for this ICU emergency.",
            )

        # Compute live ranking metrics for auditability
        ranking = rank_hospitals(
            db,
            HospitalRankRequest(
                latitude=emg.patient_latitude,
                longitude=emg.patient_longitude,
                required_specialization=emg.required_specialization,
                requires_icu=emg.requires_icu,
                max_distance_km=250.0,
                limit=50,
            ),
        )
        matched = next(
            (r for r in ranking.ranked_hospitals if r.hospital_id == hospital.hospital_id),
            None,
        )
        if matched is None:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=f"Hospital cannot fulfill required specialization '{emg.required_specialization}' or facility constraints.",
            )

        directions = hospital_directions(emg.patient_latitude, emg.patient_longitude, hospital)
        route_eta = directions["eta_minutes"] if directions else None
        if payload.expected_route_eta_minutes is not None and payload.expected_route_eta_minutes != route_eta:
            raise HTTPException(409, "The live route ETA changed or is unavailable. Review the updated ETA and try again.")

        ttl = payload.ttl_seconds or settings.PENDING_RESERVATION_TTL_SECONDS
        res = Reservation(
            reservation_id=f"RES-{uuid.uuid4().hex[:8].upper()}",
            request_id=emg.request_id,
            hospital_id=hospital.hospital_id,
            ambulance_id=emg.ambulance_id,
            requires_icu=emg.requires_icu,
            required_specialization=emg.required_specialization,
            distance_km=matched.distance_km,
            eta_minutes=route_eta if route_eta is not None else matched.eta_minutes,
            suitability_score=matched.suitability_score,
            status="PENDING",
            bed_code=None,
            ambulance_notified=False,
            expires_at=now + timedelta(seconds=ttl),
            created_at=now,
            updated_at=now,
        )
        emg.status = "PENDING_HOSPITAL"
        emg.updated_at = now
        db.add(res)
        db.commit()
        db.refresh(res)
        return _reservation_to_out(res, hospital.name)


def accept_reservation(db: Session, reservation_id: str) -> ReservationOut:
    """Atomically locks hospital & reservation rows, prevents double booking, and reserves the bed."""
    release_expired_reservations(db)
    now = utcnow()

    with db_runtime.write_lock:
        res_q = db.query(Reservation).filter(Reservation.reservation_id == reservation_id)
        if db_runtime.is_postgres:
            res_q = res_q.with_for_update()
        res = res_q.first()
        if res is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"Reservation '{reservation_id}' not found.",
            )

        if res.status != "PENDING":
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=f"Cannot accept reservation in '{res.status}' state.",
            )

        exp = ensure_utc(res.expires_at)
        if exp is not None and exp <= now:
            res.status = "EXPIRED"
            res.released_at = now
            db.commit()
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Reservation request expired before confirmation.",
            )

        existing_confirmed = (
            db.query(Reservation)
            .filter(
                Reservation.request_id == res.request_id,
                Reservation.status == "CONFIRMED",
                Reservation.reservation_id != res.reservation_id,
            )
            .first()
        )
        if existing_confirmed is not None:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Emergency already has a confirmed bed at another hospital.",
            )

        hosp_q = db.query(Hospital).filter(Hospital.hospital_id == res.hospital_id)
        if db_runtime.is_postgres:
            hosp_q = hosp_q.with_for_update()
        hospital = hosp_q.first()
        if hospital is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Target hospital no longer exists.",
            )

        if hospital.emergency_status != "Active":
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Hospital emergency intake is Inactive.",
            )
        if hospital.available_emergency_beds < 1 or hospital.available_beds < 1:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="No emergency beds available to confirm reservation (prevented overbooking).",
            )
        if res.requires_icu and hospital.available_icu_beds < 1:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="No ICU beds available to confirm reservation (prevented overbooking).",
            )

        # Reserve the bed atomically
        hospital.reserved_emergency_beds += 1
        if res.requires_icu:
            hospital.reserved_icu_beds += 1
        recalculate_hospital_availability(hospital)

        prefix = "ICU-ER" if res.requires_icu else "ER"
        slot_num = hospital.occupied_emergency_beds + hospital.reserved_emergency_beds
        res.status = "CONFIRMED"
        res.bed_code = f"{prefix}-{slot_num:02d}"
        res.confirmed_at = now
        res.expires_at = confirmed_hold_until(now, res.eta_minutes)
        res.ambulance_notified = True
        res.updated_at = now

        # Auto-cancel any competing PENDING requests for the same emergency
        competing = (
            db.query(Reservation)
            .filter(
                Reservation.request_id == res.request_id,
                Reservation.reservation_id != res.reservation_id,
                Reservation.status == "PENDING",
            )
            .all()
        )
        for other in competing:
            other.status = "CANCELLED"
            other.rejection_reason = "Superseded by confirmed reservation at another hospital."
            other.released_at = now
            other.updated_at = now

        emg = (
            db.query(EmergencyRequest)
            .filter(EmergencyRequest.request_id == res.request_id)
            .first()
        )
        if emg is not None:
            emg.status = "CONFIRMED"
            emg.assigned_hospital_id = hospital.hospital_id
            emg.updated_at = now

        amb = (
            db.query(Ambulance)
            .filter(Ambulance.ambulance_id == res.ambulance_id)
            .first()
        )
        if amb is not None:
            amb.target_hospital_id = hospital.hospital_id
            amb.active_request_id = res.request_id
            amb.status = "EN_ROUTE"
            amb.eta_minutes = res.eta_minutes
            amb.updated_at = now

        db.commit()
        db.refresh(res)
        return _reservation_to_out(res, hospital.name)


def reject_reservation(
    db: Session, reservation_id: str, reason: Optional[str] = None
) -> ReservationOut:
    now = utcnow()
    with db_runtime.write_lock:
        res = (
            db.query(Reservation)
            .filter(Reservation.reservation_id == reservation_id)
            .first()
        )
        if res is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"Reservation '{reservation_id}' not found.",
            )
        if res.status != "PENDING":
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=f"Only PENDING reservations can be rejected (current: {res.status}).",
            )

        res.status = "REJECTED"
        res.rejection_reason = reason or "Rejected by hospital operator."
        res.released_at = now
        res.updated_at = now

        emg = (
            db.query(EmergencyRequest)
            .filter(EmergencyRequest.request_id == res.request_id)
            .first()
        )
        if emg is not None and emg.status == "PENDING_HOSPITAL":
            other_pending = (
                db.query(Reservation)
                .filter(
                    Reservation.request_id == res.request_id,
                    Reservation.reservation_id != res.reservation_id,
                    Reservation.status == "PENDING",
                )
                .count()
            )
            if other_pending == 0:
                emg.status = "SEARCHING"
                emg.updated_at = now

        hosp = db.query(Hospital).filter(Hospital.hospital_id == res.hospital_id).first()
        db.commit()
        db.refresh(res)
        return _reservation_to_out(res, hosp.name if hosp else res.hospital_id)


def cancel_reservation(
    db: Session, reservation_id: str, reason: Optional[str] = None
) -> ReservationOut:
    now = utcnow()
    with db_runtime.write_lock:
        res = (
            db.query(Reservation)
            .filter(Reservation.reservation_id == reservation_id)
            .first()
        )
        if res is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"Reservation '{reservation_id}' not found.",
            )
        if res.status not in ("PENDING", "CONFIRMED"):
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=f"Cannot cancel reservation in '{res.status}' state.",
            )

        was_confirmed = res.status == "CONFIRMED"
        res.status = "CANCELLED"
        res.rejection_reason = reason or "Cancelled by dispatcher."
        res.released_at = now
        res.updated_at = now

        hosp = db.query(Hospital).filter(Hospital.hospital_id == res.hospital_id).first()
        if was_confirmed and hosp is not None:
            hosp.reserved_emergency_beds = max(0, hosp.reserved_emergency_beds - 1)
            if res.requires_icu:
                hosp.reserved_icu_beds = max(0, hosp.reserved_icu_beds - 1)
            recalculate_hospital_availability(hosp)

        emg = (
            db.query(EmergencyRequest)
            .filter(EmergencyRequest.request_id == res.request_id)
            .first()
        )
        if emg is not None and emg.status in ("PENDING_HOSPITAL", "CONFIRMED"):
            emg.status = "SEARCHING"
            emg.assigned_hospital_id = None
            emg.updated_at = now

        if was_confirmed:
            amb = (
                db.query(Ambulance)
                .filter(Ambulance.ambulance_id == res.ambulance_id)
                .first()
            )
            if amb is not None and amb.active_request_id == res.request_id:
                amb.target_hospital_id = None
                amb.status = "DISPATCHED"
                amb.eta_minutes = None
                amb.updated_at = now

        db.commit()
        db.refresh(res)
        return _reservation_to_out(res, hosp.name if hosp else res.hospital_id)


def checkin_reservation(db: Session, reservation_id: str) -> ReservationOut:
    """Converts a CONFIRMED reservation hold into an occupied bed when ambulance arrives."""
    now = utcnow()
    with db_runtime.write_lock:
        res = (
            db.query(Reservation)
            .filter(Reservation.reservation_id == reservation_id)
            .first()
        )
        if res is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"Reservation '{reservation_id}' not found.",
            )
        if res.status != "CONFIRMED":
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Only CONFIRMED reservations can be checked in.",
            )

        hosp = db.query(Hospital).filter(Hospital.hospital_id == res.hospital_id).first()
        if hosp is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND, detail="Hospital not found."
            )

        hosp.reserved_emergency_beds = max(0, hosp.reserved_emergency_beds - 1)
        hosp.occupied_emergency_beds = min(
            hosp.total_emergency_beds, hosp.occupied_emergency_beds + 1
        )
        hosp.occupied_beds = min(hosp.total_beds, hosp.occupied_beds + 1)
        if res.requires_icu:
            hosp.reserved_icu_beds = max(0, hosp.reserved_icu_beds - 1)
            hosp.occupied_icu_beds = min(hosp.total_icu_beds, hosp.occupied_icu_beds + 1)
        recalculate_hospital_availability(hosp)

        res.status = "COMPLETED"
        res.released_at = now
        res.updated_at = now

        emg = (
            db.query(EmergencyRequest)
            .filter(EmergencyRequest.request_id == res.request_id)
            .first()
        )
        if emg is not None:
            emg.status = "COMPLETED"
            emg.updated_at = now

        amb = (
            db.query(Ambulance)
            .filter(Ambulance.ambulance_id == res.ambulance_id)
            .first()
        )
        if amb is not None:
            amb.latitude = hosp.latitude
            amb.longitude = hosp.longitude
            amb.location = make_wkt_point(hosp.longitude, hosp.latitude)
            amb.status = "AT_HOSPITAL"
            amb.eta_minutes = 0.0
            amb.updated_at = now

        db.commit()
        db.refresh(res)
        return _reservation_to_out(res, hosp.name)
