from __future__ import annotations

import uuid
from datetime import timedelta

from sqlalchemy.orm import Session

from app.models import Ambulance, EmergencyRequest, Hospital, Reservation, make_wkt_point, utcnow


def compute_readiness(
    emergency_status: str,
    available_emergency_beds: int,
    available_beds: int,
    total_beds: int,
) -> str:
    if emergency_status != "Active":
        return "Offline"
    if total_beds <= 0 or available_emergency_beds <= 0 or available_beds <= 0:
        return "Critical"
    occupancy_ratio = 1.0 - (available_beds / total_beds)
    if available_emergency_beds <= 2 or occupancy_ratio >= 0.85:
        return "Critical"
    if available_emergency_beds <= 5 or occupancy_ratio >= 0.72:
        return "Limited"
    return "Ready"


INITIAL_HOSPITALS = [
    {
        "hospital_id": "HOSP-001",
        "name": "Lilavati Hospital & Research Centre (Bandra)",
        "city": "Mumbai",
        "latitude": 19.0509,
        "longitude": 72.8286,
        "total_beds": 320,
        "occupied_beds": 218,
        "total_icu_beds": 48,
        "occupied_icu_beds": 34,
        "total_emergency_beds": 26,
        "occupied_emergency_beds": 14,
        "emergency_status": "Active",
        "specializations": ["Trauma", "Cardiac", "Neurology", "General Emergency", "ICU"],
        "operator_contact": "+91-22-2656-8000",
    },
    {
        "hospital_id": "HOSP-002",
        "name": "Kokilaben Dhirubhai Ambani Hospital (Andheri)",
        "city": "Mumbai",
        "latitude": 19.1312, "longitude": 72.8251,
        "total_beds": 400, "occupied_beds": 260,
        "total_icu_beds": 68, "occupied_icu_beds": 42,
        "total_emergency_beds": 30, "occupied_emergency_beds": 16,
        "emergency_status": "Active",
        "specializations": ["Cardiac", "Neurology", "Trauma", "Pediatrics", "General Emergency", "ICU"],
        "operator_contact": "+91-22-4269-6969",
    },
    {
        "hospital_id": "HOSP-003",
        "name": "Apex Multispeciality Hospital (Borivali)",
        "city": "Mumbai",
        "latitude": 19.2288, "longitude": 72.8567,
        "total_beds": 160, "occupied_beds": 126,
        "total_icu_beds": 22, "occupied_icu_beds": 18,
        "total_emergency_beds": 16, "occupied_emergency_beds": 12,
        "emergency_status": "Active",
        "specializations": ["Trauma", "General Emergency", "Cardiac", "ICU"],
        "operator_contact": "+91-22-2890-4455",
    },
]


INITIAL_AMBULANCES = [
    {
        "ambulance_id": "AMB-101",
        "call_sign": "Mumbai-EMS-101 (Bandra)",
        "latitude": 19.0607,
        "longitude": 72.8362,
        "status": "AVAILABLE",
    },
    {
        "ambulance_id": "AMB-102",
        "call_sign": "Mumbai-EMS-102 (Andheri)",
        "latitude": 19.1197,
        "longitude": 72.8464,
        "status": "EN_ROUTE",
    },
    {
        "ambulance_id": "AMB-103",
        "call_sign": "Mumbai-EMS-103 (Santacruz)",
        "latitude": 19.0843,
        "longitude": 72.8396,
        "status": "DISPATCHED",
    },
    {
        "ambulance_id": "AMB-104",
        "call_sign": "Mumbai-EMS-104 (Borivali)",
        "latitude": 19.2307,
        "longitude": 72.8567,
        "status": "AVAILABLE",
    },
    {
        "ambulance_id": "AMB-105",
        "call_sign": "Lilavati-EMS-01 (Bandra)",
        "latitude": 19.0525,
        "longitude": 72.8305,
        "status": "AVAILABLE",
    },
    {
        "ambulance_id": "AMB-106",
        "call_sign": "Lilavati-EMS-02 (Bandra)",
        "latitude": 19.0488,
        "longitude": 72.8264,
        "status": "AVAILABLE",
    },
    {
        "ambulance_id": "AMB-107",
        "call_sign": "Kokilaben-EMS-01 (Andheri)",
        "latitude": 19.1330,
        "longitude": 72.8270,
        "status": "AVAILABLE",
    },
    {
        "ambulance_id": "AMB-108",
        "call_sign": "Kokilaben-EMS-02 (Andheri)",
        "latitude": 19.1292,
        "longitude": 72.8232,
        "status": "AVAILABLE",
    },
    {
        "ambulance_id": "AMB-109",
        "call_sign": "Apex-EMS-01 (Borivali)",
        "latitude": 19.2304,
        "longitude": 72.8585,
        "status": "AVAILABLE",
    },
    {
        "ambulance_id": "AMB-110",
        "call_sign": "Apex-EMS-02 (Borivali)",
        "latitude": 19.2268,
        "longitude": 72.8548,
        "status": "AVAILABLE",
    },
]


def seed_initial_data(db: Session, is_demo: bool = True) -> None:
    if db.query(Hospital.hospital_id).first() is not None:
        return

    now = utcnow()
    for item in INITIAL_HOSPITALS:
        avail_beds = max(0, item["total_beds"] - item["occupied_beds"])
        avail_icu = max(0, item["total_icu_beds"] - item["occupied_icu_beds"])
        avail_emg = max(0, item["total_emergency_beds"] - item["occupied_emergency_beds"])
        readiness = compute_readiness(
            item["emergency_status"], avail_emg, avail_beds, item["total_beds"]
        )
        db.add(
            Hospital(
                hospital_id=item["hospital_id"],
                name=item["name"],
                city=item["city"],
                latitude=item["latitude"],
                longitude=item["longitude"],
                location=make_wkt_point(item["longitude"], item["latitude"]),
                total_beds=item["total_beds"],
                occupied_beds=item["occupied_beds"],
                available_beds=avail_beds,
                total_icu_beds=item["total_icu_beds"],
                occupied_icu_beds=item["occupied_icu_beds"],
                available_icu_beds=avail_icu,
                total_emergency_beds=item["total_emergency_beds"],
                occupied_emergency_beds=item["occupied_emergency_beds"],
                available_emergency_beds=avail_emg,
                reserved_emergency_beds=0,
                reserved_icu_beds=0,
                emergency_status=item["emergency_status"],
                readiness_status=readiness,
                specializations=item["specializations"],
                operator_contact=item["operator_contact"],
                is_simulated=is_demo,
                created_at=now,
                updated_at=now,
            )
        )

    db.flush()

    # Seed an initial active emergency + pending reservation to demonstrate the operator workflow
    req_id = f"EMG-{uuid.uuid4().hex[:8].upper()}"
    emg_req = EmergencyRequest(
        request_id=req_id,
        ambulance_id="AMB-102",
        patient_latitude=19.1136,
        patient_longitude=72.8492,
        location=make_wkt_point(72.8492, 19.1136),
        severity="Critical",
        required_specialization="Cardiac",
        requires_icu=True,
        patient_notes="Suspected acute coronary event near Andheri Subway (SV Road waterlogging detour)",
        status="PENDING_HOSPITAL",
        assigned_hospital_id=None,
        created_at=now,
        updated_at=now,
    )
    db.add(emg_req)
    db.flush()

    pending_res = Reservation(
        reservation_id=f"RES-{uuid.uuid4().hex[:8].upper()}",
        request_id=req_id,
        hospital_id="HOSP-002",
        ambulance_id="AMB-102",
        requires_icu=True,
        required_specialization="Cardiac",
        distance_km=2.18,
        eta_minutes=5.5,
        suitability_score=91.4,
        status="PENDING",
        bed_code=None,
        ambulance_notified=False,
        expires_at=now + timedelta(minutes=5),
        created_at=now,
        updated_at=now,
    )
    db.add(pending_res)

    for amb in INITIAL_AMBULANCES:
        target_hosp = "HOSP-002" if amb["ambulance_id"] == "AMB-102" else None
        active_req = req_id if amb["ambulance_id"] == "AMB-102" else None
        eta = 5.5 if amb["ambulance_id"] == "AMB-102" else None
        db.add(
            Ambulance(
                ambulance_id=amb["ambulance_id"],
                call_sign=amb["call_sign"],
                latitude=amb["latitude"],
                longitude=amb["longitude"],
                location=make_wkt_point(amb["longitude"], amb["latitude"]),
                status=amb["status"],
                target_hospital_id=target_hosp,
                active_request_id=active_req,
                eta_minutes=eta,
                updated_at=now,
            )
        )

    db.commit()
