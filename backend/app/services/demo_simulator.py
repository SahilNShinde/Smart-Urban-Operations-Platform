from __future__ import annotations

import random
from typing import Optional

from sqlalchemy.orm import Session

from app.config import get_settings
from app.database import db_runtime
from app.models import Ambulance, Hospital, make_wkt_point, utcnow
from app.services.hospital_service import build_snapshot, recalculate_hospital_availability


def simulate_demo_tick(db: Session) -> Optional[dict]:
    """Simulates realistic bed occupancy and ambulance telemetry in DEMO MODE."""
    if not db_runtime.demo_mode:
        return None

    with db_runtime.write_lock:
        hospitals = (
            db.query(Hospital).filter(Hospital.emergency_status == "Active").all()
        )
        if not hospitals:
            return None

        chosen = random.choice(hospitals)
        delta_general = random.choice([-2, -1, 1, 2])
        new_occ = max(
            chosen.occupied_emergency_beds + chosen.occupied_icu_beds,
            min(chosen.total_beds - chosen.reserved_emergency_beds, chosen.occupied_beds + delta_general),
        )
        chosen.occupied_beds = new_occ

        if chosen.total_emergency_beds > 2:
            delta_emg = random.choice([-1, 0, 1])
            chosen.occupied_emergency_beds = max(
                0,
                min(
                    chosen.total_emergency_beds - chosen.reserved_emergency_beds,
                    chosen.occupied_emergency_beds + delta_emg,
                ),
            )

        if chosen.total_icu_beds > 2:
            delta_icu = random.choice([-1, 0, 0, 1])
            chosen.occupied_icu_beds = max(
                0,
                min(
                    chosen.total_icu_beds - chosen.reserved_icu_beds,
                    chosen.occupied_icu_beds + delta_icu,
                ),
            )

        chosen.is_simulated = True
        recalculate_hospital_availability(chosen)

        if get_settings().SIMULATE_AMBULANCE_MOVEMENT:
            # Nudge EN_ROUTE ambulances slightly closer to target hospital
            en_route = (
                db.query(Ambulance)
                .filter(Ambulance.status == "EN_ROUTE", Ambulance.target_hospital_id.isnot(None))
                .all()
            )
            hosp_map = {h.hospital_id: h for h in hospitals}
            for amb in en_route:
                target = hosp_map.get(amb.target_hospital_id or "")
                if target is not None:
                    amb.latitude = round(amb.latitude + (target.latitude - amb.latitude) * 0.12, 6)
                    amb.longitude = round(amb.longitude + (target.longitude - amb.longitude) * 0.12, 6)
                    amb.location = make_wkt_point(amb.longitude, amb.latitude)
                    if amb.eta_minutes is not None and amb.eta_minutes > 1.0:
                        amb.eta_minutes = round(max(1.0, amb.eta_minutes - 0.6), 1)
                    amb.updated_at = utcnow()

        db.commit()
        snapshot = build_snapshot(db)
        return {
            "simulated_hospital_id": chosen.hospital_id,
            "simulated_hospital_name": chosen.name,
            "snapshot": snapshot.model_dump(mode="json"),
        }
