from __future__ import annotations

import math
from datetime import timezone, timedelta

from app.config import get_settings
from app.models import utcnow
from app.services.mapbox import hospital_etas
from app.services.traffic import travel_estimate, zone_at
from typing import List, Tuple

from sqlalchemy import func
from sqlalchemy.orm import Session

from app.database import db_runtime
from app.models import Hospital
from app.schemas import (
    HospitalRankingResponse,
    HospitalRankRequest,
    RankedHospitalOut,
    ScoreBreakdown,
)

READINESS_WEIGHTS = {
    "Ready": 1.0,
    "Limited": 0.65,
    "Critical": 0.25,
    "Offline": 0.0,
}


def haversine_km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    earth_radius_km = 6371.0088
    phi1, phi2 = math.radians(lat1), math.radians(lat2)
    dphi = math.radians(lat2 - lat1)
    dlambda = math.radians(lon2 - lon1)
    a = (
        math.sin(dphi / 2) ** 2
        + math.cos(phi1) * math.cos(phi2) * math.sin(dlambda / 2) ** 2
    )
    return earth_radius_km * 2 * math.atan2(math.sqrt(a), math.sqrt(1 - a))


def _supports_specialization(hospital: Hospital, required: str) -> bool:
    req = required.strip().lower()
    if not req or req == "general" or req == "general emergency":
        return len(hospital.specializations or []) > 0
    specs = [s.strip().lower() for s in (hospital.specializations or [])]
    return any(req == s or req in s for s in specs)


def _fetch_hospitals_with_distance(
    db: Session, latitude: float, longitude: float, max_distance_km: float
) -> Tuple[List[Tuple[Hospital, float]], str]:
    """Queries PostGIS ST_Distance/ST_DWithin when on PostgreSQL, or geodesic fallback."""
    if db_runtime.is_postgis:
        patient_geog = func.ST_GeogFromText(
            f"SRID=4326;POINT({longitude:.6f} {latitude:.6f})"
        )
        distance_meters = func.ST_Distance(Hospital.location, patient_geog)
        rows = (
            db.query(Hospital, distance_meters.label("distance_m"))
            .filter(func.ST_DWithin(Hospital.location, patient_geog, max_distance_km * 1000.0))
            .all()
        )
        return [(h, float(dist_m) / 1000.0) for h, dist_m in rows], "PostGIS ST_Distance / ST_DWithin"

    all_hospitals = db.query(Hospital).all()
    results: List[Tuple[Hospital, float]] = []
    for h in all_hospitals:
        dist = haversine_km(latitude, longitude, h.latitude, h.longitude)
        if dist <= max_distance_km:
            results.append((h, dist))
    return results, "Haversine Fallback (DEMO MODE)"


def rank_hospitals(db: Session, req: HospitalRankRequest) -> HospitalRankingResponse:
    candidates_with_dist, spatial_engine = _fetch_hospitals_with_distance(
        db, req.latitude, req.longitude, req.max_distance_km
    )

    now = utcnow()
    origin = zone_at(req.latitude, req.longitude)
    max_age = timedelta(minutes=get_settings().AVAILABILITY_MAX_AGE_MINUTES)
    stale_count = 0
    excluded_count = 0
    scored: List[Tuple[float, RankedHospitalOut]] = []

    eligible = []
    for h, dist_km in candidates_with_dist:
        # Exclude inactive hospitals & hospitals missing required emergency/ICU/specialization facilities
        if h.emergency_status != "Active" or h.readiness_status == "Offline":
            excluded_count += 1
            continue
        if h.available_emergency_beds <= 0 or h.available_beds <= 0:
            excluded_count += 1
            continue
        if req.requires_icu and h.available_icu_beds <= 0:
            excluded_count += 1
            continue
        if not _supports_specialization(h, req.required_specialization):
            excluded_count += 1
            continue

        updated = h.updated_at
        if updated and updated.tzinfo is None:
            updated = updated.replace(tzinfo=timezone.utc)
        if not updated or not timedelta(0) <= now - updated <= max_age:
            excluded_count += 1
            stale_count += 1
            continue
        if not 0 <= h.occupied_beds <= h.total_beds or h.total_beds <= 0:
            excluded_count += 1
            continue
        eligible.append((h, dist_km, updated))

    route_minutes = hospital_etas(req.latitude, req.longitude, [h for h, _, _ in eligible])
    for h, dist_km, updated in eligible:
        occupancy = h.occupied_beds / h.total_beds
        capacity_score = 100 * (1 - occupancy)
        if h.hospital_id in route_minutes:
            eta_minutes = route_minutes[h.hospital_id]
            if eta_minutes is None:
                excluded_count += 1
                continue
            eta_source = "Mapbox driving traffic"
        else:
            eta_minutes, eta_source = travel_estimate(
                origin, zone_at(h.latitude, h.longitude), now, dist_km, req.traffic_speed_kmh
            )

        # Normalized scoring components (0..100 each, weighted sum = 100)
        distance_score = max(0.0, 100.0 * math.exp(-dist_km / 10.0))
        eta_score = max(0.0, 100.0 * math.exp(-eta_minutes / 25.0))
        emg_ratio = min(1.0, h.available_emergency_beds / max(1, h.total_emergency_beds))
        emergency_bed_score = min(100.0, (emg_ratio * 60.0) + min(40.0, h.available_emergency_beds * 4.0))

        if req.requires_icu:
            icu_score = min(100.0, 40.0 + min(60.0, h.available_icu_beds * 8.0))
        else:
            icu_score = min(100.0, 60.0 + min(40.0, h.available_icu_beds * 4.0))

        exact_spec = req.required_specialization.strip().lower() in [
            s.strip().lower() for s in (h.specializations or [])
        ]
        specialization_score = 100.0 if exact_spec else 75.0
        readiness_score = READINESS_WEIGHTS.get(h.readiness_status, 0.5) * 100.0

        suitability_score = round(0.60 * eta_score + 0.40 * capacity_score, 2)

        facilities = [f"ER Beds: {h.available_emergency_beds}/{h.total_emergency_beds}"]
        if h.available_icu_beds > 0:
            facilities.append(f"ICU: {h.available_icu_beds}/{h.total_icu_beds}")
        facilities.extend(h.specializations or [])

        item = RankedHospitalOut(
            rank=0,
            eta_source=eta_source,
            occupancy_rate=round(occupancy, 4),
            availability_updated_at=updated,
            reason=(f"ETA {eta_minutes} min ({eta_score:.1f}/100, weight 60%); "
                    f"{occupancy:.0%} occupied ({capacity_score:.1f}/100 capacity, weight 40%)."),

            hospital_id=h.hospital_id,
            name=h.name,
            city=h.city,
            latitude=h.latitude,
            longitude=h.longitude,
            distance_km=round(dist_km, 2),
            eta_minutes=eta_minutes,
            suitability_score=suitability_score,
            score_breakdown=ScoreBreakdown(
                capacity_score=round(capacity_score, 1),
                distance_score=round(distance_score, 1),
                emergency_bed_score=round(emergency_bed_score, 1),
                icu_score=round(icu_score, 1),
                specialization_score=round(specialization_score, 1),
                readiness_score=round(readiness_score, 1),
                eta_score=round(eta_score, 1),
            ),
            available_beds=h.available_beds,
            available_emergency_beds=h.available_emergency_beds,
            available_icu_beds=h.available_icu_beds,
            total_beds=h.total_beds,
            total_icu_beds=h.total_icu_beds,
            readiness_status=h.readiness_status,
            emergency_status=h.emergency_status,
            specializations=list(h.specializations or []),
            available_facilities=facilities,
            spatial_engine=spatial_engine,
        )
        scored.append((suitability_score, item))

    scored.sort(key=lambda pair: (-pair[0], pair[1].eta_minutes, pair[1].hospital_id))
    ranked = [pair[1] for pair in scored[: req.limit]]
    for idx, entry in enumerate(ranked, start=1):
        entry.rank = idx

    return HospitalRankingResponse(
        stale_count=stale_count,
        selected_hospital_id=ranked[0].hospital_id if ranked else None,
        patient_latitude=req.latitude,
        patient_longitude=req.longitude,
        required_specialization=req.required_specialization,
        requires_icu=req.requires_icu,
        spatial_engine=spatial_engine,
        excluded_count=excluded_count,
        ranked_hospitals=ranked,
    )
