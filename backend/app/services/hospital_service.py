from __future__ import annotations

from typing import List, Optional

from fastapi import HTTPException, status
from sqlalchemy.orm import Session

from app.database import db_runtime
from app.models import Ambulance, EmergencyRequest, Hospital, Reservation, make_wkt_point, utcnow
from app.schemas import (
    AmbulanceOut,
    DashboardSnapshot,
    EmergencyRequestOut,
    HospitalBedUpdateRequest,
    HospitalOut,
    HospitalOverviewStats,
    HospitalRegisterRequest,
)
from app.seed import compute_readiness


def recalculate_hospital_availability(hospital: Hospital) -> None:
    """Recalculates available bed counts and readiness invariants in one shared place."""
    hospital.available_beds = max(
        0, hospital.total_beds - hospital.occupied_beds - hospital.reserved_emergency_beds
    )
    hospital.available_icu_beds = max(
        0, hospital.total_icu_beds - hospital.occupied_icu_beds - hospital.reserved_icu_beds
    )
    hospital.available_emergency_beds = max(
        0,
        hospital.total_emergency_beds
        - hospital.occupied_emergency_beds
        - hospital.reserved_emergency_beds,
    )
    hospital.readiness_status = compute_readiness(
        hospital.emergency_status,
        hospital.available_emergency_beds,
        hospital.available_beds,
        hospital.total_beds,
    )
    hospital.updated_at = utcnow()


def hospital_to_out(h: Hospital) -> HospitalOut:
    occupancy_rate = round((h.occupied_beds / h.total_beds) * 100.0, 1) if h.total_beds > 0 else 0.0
    return HospitalOut(
        hospital_id=h.hospital_id,
        name=h.name,
        city=h.city,
        latitude=h.latitude,
        longitude=h.longitude,
        total_beds=h.total_beds,
        occupied_beds=h.occupied_beds,
        available_beds=h.available_beds,
        total_icu_beds=h.total_icu_beds,
        occupied_icu_beds=h.occupied_icu_beds,
        available_icu_beds=h.available_icu_beds,
        total_emergency_beds=h.total_emergency_beds,
        occupied_emergency_beds=h.occupied_emergency_beds,
        available_emergency_beds=h.available_emergency_beds,
        reserved_emergency_beds=h.reserved_emergency_beds,
        reserved_icu_beds=h.reserved_icu_beds,
        emergency_status=h.emergency_status,
        readiness_status=h.readiness_status,
        specializations=list(h.specializations or []),
        operator_contact=h.operator_contact,
        is_simulated=bool(h.is_simulated or db_runtime.demo_mode),
        occupancy_rate=occupancy_rate,
        updated_at=h.updated_at,
    )


def register_hospital(db: Session, payload: HospitalRegisterRequest) -> HospitalOut:
    with db_runtime.write_lock:
        existing = (
            db.query(Hospital).filter(Hospital.hospital_id == payload.hospital_id).first()
        )
        if existing is not None:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=f"Hospital ID '{payload.hospital_id}' is already registered.",
            )

        hospital = Hospital(
            hospital_id=payload.hospital_id,
            name=payload.name.strip(),
            city=payload.city.strip(),
            latitude=payload.latitude,
            longitude=payload.longitude,
            location=make_wkt_point(payload.longitude, payload.latitude),
            total_beds=payload.total_beds,
            occupied_beds=payload.occupied_beds,
            available_beds=0,
            total_icu_beds=payload.total_icu_beds,
            occupied_icu_beds=payload.occupied_icu_beds,
            available_icu_beds=0,
            total_emergency_beds=payload.total_emergency_beds,
            occupied_emergency_beds=payload.occupied_emergency_beds,
            available_emergency_beds=0,
            reserved_emergency_beds=0,
            reserved_icu_beds=0,
            emergency_status=payload.emergency_status,
            specializations=payload.specializations or ["General Emergency"],
            operator_contact=payload.operator_contact,
            is_simulated=db_runtime.demo_mode,
        )
        recalculate_hospital_availability(hospital)
        db.add(hospital)
        db.commit()
        db.refresh(hospital)
        return hospital_to_out(hospital)


def list_hospitals(
    db: Session,
    search: Optional[str] = None,
    emergency_status: Optional[str] = None,
    readiness_status: Optional[str] = None,
) -> List[HospitalOut]:
    query = db.query(Hospital)
    if emergency_status:
        query = query.filter(Hospital.emergency_status == emergency_status)
    if readiness_status:
        query = query.filter(Hospital.readiness_status == readiness_status)

    rows = query.order_by(Hospital.hospital_id.asc()).all()
    if search:
        term = search.strip().lower()
        rows = [
            h
            for h in rows
            if term in h.name.lower()
            or term in h.city.lower()
            or term in h.hospital_id.lower()
            or any(term in sp.lower() for sp in (h.specializations or []))
        ]
    return [hospital_to_out(h) for h in rows]


def update_hospital_beds(
    db: Session, hospital_id: str, payload: HospitalBedUpdateRequest
) -> HospitalOut:
    with db_runtime.write_lock:
        hospital_q = db.query(Hospital).filter(Hospital.hospital_id == hospital_id)
        if db_runtime.is_postgres:
            hospital_q = hospital_q.with_for_update()
        hospital = hospital_q.first()
        if hospital is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"Hospital '{hospital_id}' not found.",
            )

        new_total = payload.total_beds if payload.total_beds is not None else hospital.total_beds
        new_occ = payload.occupied_beds if payload.occupied_beds is not None else hospital.occupied_beds
        new_total_icu = (
            payload.total_icu_beds
            if payload.total_icu_beds is not None
            else hospital.total_icu_beds
        )
        new_occ_icu = (
            payload.occupied_icu_beds
            if payload.occupied_icu_beds is not None
            else hospital.occupied_icu_beds
        )
        new_total_emg = (
            payload.total_emergency_beds
            if payload.total_emergency_beds is not None
            else hospital.total_emergency_beds
        )
        new_occ_emg = (
            payload.occupied_emergency_beds
            if payload.occupied_emergency_beds is not None
            else hospital.occupied_emergency_beds
        )

        if new_occ + hospital.reserved_emergency_beds > new_total:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="occupied_beds + active reservations cannot exceed total_beds.",
            )
        if new_total_icu > new_total or new_total_emg > new_total:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="ICU/Emergency bed totals cannot exceed total_beds.",
            )
        if new_occ_icu + hospital.reserved_icu_beds > new_total_icu:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="occupied_icu_beds + reserved ICU beds cannot exceed total_icu_beds.",
            )
        if new_occ_emg + hospital.reserved_emergency_beds > new_total_emg:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="occupied_emergency_beds + reserved emergency beds cannot exceed total_emergency_beds.",
            )

        hospital.total_beds = new_total
        hospital.occupied_beds = new_occ
        hospital.total_icu_beds = new_total_icu
        hospital.occupied_icu_beds = new_occ_icu
        hospital.total_emergency_beds = new_total_emg
        hospital.occupied_emergency_beds = new_occ_emg
        if payload.emergency_status is not None:
            hospital.emergency_status = payload.emergency_status

        recalculate_hospital_availability(hospital)
        db.commit()
        db.refresh(hospital)
        return hospital_to_out(hospital)


def get_overview_stats(db: Session) -> HospitalOverviewStats:
    hospitals = db.query(Hospital).all()
    active_emergencies = (
        db.query(EmergencyRequest)
        .filter(EmergencyRequest.status.in_(["SEARCHING", "PENDING_HOSPITAL", "CONFIRMED"]))
        .count()
    )
    incoming_ambulances = (
        db.query(Ambulance).filter(Ambulance.status.in_(["DISPATCHED", "EN_ROUTE"])).count()
    )
    pending_reservations = (
        db.query(Reservation).filter(Reservation.status == "PENDING").count()
    )
    confirmed_reservations = (
        db.query(Reservation).filter(Reservation.status == "CONFIRMED").count()
    )

    return HospitalOverviewStats(
        total_hospitals=len(hospitals),
        active_hospitals=sum(1 for h in hospitals if h.emergency_status == "Active"),
        total_beds=sum(h.total_beds for h in hospitals),
        occupied_beds=sum(h.occupied_beds for h in hospitals),
        available_beds=sum(h.available_beds for h in hospitals),
        available_icu_beds=sum(h.available_icu_beds for h in hospitals),
        available_emergency_beds=sum(h.available_emergency_beds for h in hospitals),
        emergency_requests=active_emergencies,
        incoming_ambulances=incoming_ambulances,
        pending_reservations=pending_reservations,
        confirmed_reservations=confirmed_reservations,
        demo_mode=db_runtime.demo_mode,
        demo_reason=db_runtime.demo_reason,
        storage_backend="postgresql+postgis" if db_runtime.is_postgis else "sqlite-demo-fallback",
    )


def build_snapshot(db: Session) -> DashboardSnapshot:
    from app.services.reservation_service import list_emergencies, list_reservations

    hospitals = list_hospitals(db)
    hosp_map = {h.hospital_id: h.name for h in hospitals}
    reservations = list_reservations(db)
    confirmed_by_req = {
        r.request_id: r for r in reservations if r.status == "CONFIRMED"
    }

    ambulances_db = db.query(Ambulance).order_by(Ambulance.ambulance_id.asc()).all()
    ambulances = []
    for a in ambulances_db:
        conf = confirmed_by_req.get(a.active_request_id or "")
        ambulances.append(
            AmbulanceOut(
                ambulance_id=a.ambulance_id,
                call_sign=a.call_sign,
                latitude=a.latitude,
                longitude=a.longitude,
                status=a.status,
                target_hospital_id=a.target_hospital_id,
                target_hospital_name=hosp_map.get(a.target_hospital_id or ""),
                active_request_id=a.active_request_id,
                eta_minutes=a.eta_minutes,
                reservation_confirmed=conf is not None,
                confirmed_bed_code=conf.bed_code if conf else None,
                updated_at=a.updated_at,
            )
        )

    return DashboardSnapshot(
        overview=get_overview_stats(db),
        hospitals=hospitals,
        emergencies=list_emergencies(db),
        reservations=reservations,
        ambulances=ambulances,
        metadata={"demo_mode": db_runtime.demo_mode},
    )
