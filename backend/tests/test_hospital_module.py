from __future__ import annotations

import os
import sys
import time
from datetime import timedelta
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

BACKEND_DIR = Path(__file__).resolve().parent.parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.database import db_runtime  # noqa: E402
from app.main import create_app  # noqa: E402
from app.models import Reservation, utcnow  # noqa: E402
from app.seed import seed_initial_data  # noqa: E402


@pytest.fixture()
def client(tmp_path: Path):
    db_file = tmp_path / "test_hospitals.db"
    db_runtime.init(f"sqlite:///{db_file}")
    db_runtime.create_tables()
    assert db_runtime.SessionLocal is not None
    with db_runtime.SessionLocal() as db:
        seed_initial_data(db, is_demo=True)

    app = create_app()
    # Use TestClient without triggering Postgres override in lifespan by overriding init cleanly
    with TestClient(app) as tc:
        # Ensure test uses isolated temp sqlite DB
        db_runtime.init(f"sqlite:///{db_file}")
        db_runtime.create_tables()
        with db_runtime.SessionLocal() as db:
            seed_initial_data(db, is_demo=True)
        yield tc


def test_health_and_overview_demo_mode(client: TestClient) -> None:
    res = client.get("/health")
    assert res.status_code == 200
    body = res.json()
    assert body["status"] == "ok"
    assert body["demo_mode"] is True

    overview = client.get("/api/hospitals/overview")
    assert overview.status_code == 200
    ov = overview.json()
    assert ov["total_hospitals"] == 10
    assert ov["total_beds"] > 0
    assert ov["available_beds"] == ov["total_beds"] - ov["occupied_beds"]
    assert ov["pending_reservations"] == 1
    assert ov["demo_mode"] is True


def test_hospital_registration_and_auto_bed_calculation(client: TestClient) -> None:
    payload = {
        "hospital_id": "HOSP-TEST-99",
        "name": "Bandra Trauma Center",
        "city": "Mumbai",
        "latitude": 19.0612,
        "longitude": 72.8331,
        "total_beds": 100,
        "occupied_beds": 40,
        "total_icu_beds": 20,
        "occupied_icu_beds": 5,
        "total_emergency_beds": 12,
        "occupied_emergency_beds": 2,
        "emergency_status": "Active",
        "specializations": ["Trauma", "Cardiac"],
    }
    res = client.post("/api/hospitals/register", json=payload)
    assert res.status_code == 201
    h = res.json()
    assert h["available_beds"] == 60
    assert h["available_icu_beds"] == 15
    assert h["available_emergency_beds"] == 10
    assert h["readiness_status"] == "Ready"

    # Update occupied beds -> available beds auto-recalculated
    patch = client.patch(
        "/api/hospitals/HOSP-TEST-99/beds",
        json={"occupied_beds": 88, "occupied_emergency_beds": 11},
    )
    assert patch.status_code == 200
    updated = patch.json()
    assert updated["available_beds"] == 12
    assert updated["available_emergency_beds"] == 1
    assert updated["readiness_status"] == "Critical"


def test_ranking_excludes_inactive_and_unsuitable_hospitals(client: TestClient) -> None:
    res = client.post(
        "/api/hospitals/rank",
        json={
            "latitude": 19.12,
            "longitude": 72.84,
            "required_specialization": "Cardiac",
            "requires_icu": True,
            "max_distance_km": 40.0,
            "limit": 10,
        },
    )
    assert res.status_code == 200
    data = res.json()
    ranked = data["ranked_hospitals"]
    assert len(ranked) > 0
    # Inactive HOSP-010 and non-Cardiac hospitals must be excluded
    ids = {h["hospital_id"] for h in ranked}
    assert "HOSP-010" not in ids
    assert "HOSP-005" not in ids  # ESIC does not list Cardiac
    assert data["excluded_count"] >= 2
    scores = [h["suitability_score"] for h in ranked]
    assert scores == sorted(scores, reverse=True)
    for item in ranked:
        assert item["distance_km"] >= 0
        assert item["eta_minutes"] > 0
        assert item["available_icu_beds"] >= 1


def test_reservation_confirmation_prevents_double_booking_and_notifies_ambulance(
    client: TestClient,
) -> None:
    # Register a hospital with exactly 1 emergency bed
    client.post(
        "/api/hospitals/register",
        json={
            "hospital_id": "HOSP-SINGLE",
            "name": "Single Bed ER Clinic",
            "city": "Mumbai",
            "latitude": 19.07,
            "longitude": 72.835,
            "total_beds": 20,
            "occupied_beds": 19,
            "total_icu_beds": 4,
            "occupied_icu_beds": 3,
            "total_emergency_beds": 4,
            "occupied_emergency_beds": 3,
            "emergency_status": "Active",
            "specializations": ["Trauma", "General Emergency"],
        },
    )

    emg1 = client.post(
        "/api/emergencies",
        json={
            "ambulance_id": "AMB-201",
            "patient_latitude": 19.071,
            "patient_longitude": 72.836,
            "severity": "Critical",
            "required_specialization": "Trauma",
            "requires_icu": True,
        },
    ).json()
    emg2 = client.post(
        "/api/emergencies",
        json={
            "ambulance_id": "AMB-202",
            "patient_latitude": 19.072,
            "patient_longitude": 72.836,
            "severity": "High",
            "required_specialization": "Trauma",
            "requires_icu": True,
        },
    ).json()

    # Both send pending reservation requests while bed appears vacant
    r1 = client.post(
        "/api/reservations",
        json={"request_id": emg1["request_id"], "hospital_id": "HOSP-SINGLE"},
    )
    r2 = client.post(
        "/api/reservations",
        json={"request_id": emg2["request_id"], "hospital_id": "HOSP-SINGLE"},
    )
    assert r1.status_code == 201
    assert r2.status_code == 201
    res1 = r1.json()
    res2 = r2.json()
    assert res1["bed_confirmed_for_dispatch"] is False

    # Operator accepts r1 -> bed is reserved and ambulance notified
    acc1 = client.post(f"/api/reservations/{res1['reservation_id']}/accept")
    assert acc1.status_code == 200
    conf1 = acc1.json()
    assert conf1["status"] == "CONFIRMED"
    assert conf1["bed_confirmed_for_dispatch"] is True
    assert conf1["ambulance_notified"] is True
    assert conf1["bed_code"] is not None

    # Operator attempts to accept r2 -> prevented from double booking!
    acc2 = client.post(f"/api/reservations/{res2['reservation_id']}/accept")
    assert acc2.status_code == 409

    # Check ambulance dashboard reflects confirmed bed
    ambs = client.get("/api/ambulances").json()
    amb201 = next(a for a in ambs if a["ambulance_id"] == "AMB-201")
    assert amb201["reservation_confirmed"] is True
    assert amb201["confirmed_bed_code"] == conf1["bed_code"]
    assert amb201["target_hospital_id"] == "HOSP-SINGLE"

    # Cancel reservation -> bed automatically released back to hospital
    canc = client.post(f"/api/reservations/{res1['reservation_id']}/cancel")
    assert canc.status_code == 200
    assert canc.json()["status"] == "CANCELLED"
    hosp = client.get("/api/hospitals/HOSP-SINGLE").json()
    assert hosp["available_emergency_beds"] == 1
    assert hosp["reserved_emergency_beds"] == 0


def test_expired_reservation_auto_releases_bed(client: TestClient) -> None:
    emg = client.post(
        "/api/emergencies",
        json={
            "ambulance_id": "AMB-301",
            "patient_latitude": 19.051,
            "patient_longitude": 72.829,
            "severity": "High",
            "required_specialization": "Trauma",
            "requires_icu": False,
        },
    ).json()

    before = client.get("/api/hospitals/HOSP-001").json()
    res_req = client.post(
        "/api/reservations",
        json={"request_id": emg["request_id"], "hospital_id": "HOSP-001", "ttl_seconds": 30},
    ).json()
    confirmed = client.post(
        f"/api/reservations/{res_req['reservation_id']}/accept"
    ).json()
    assert confirmed["status"] == "CONFIRMED"

    during = client.get("/api/hospitals/HOSP-001").json()
    assert during["available_emergency_beds"] == before["available_emergency_beds"] - 1

    # Force expires_at into the past and trigger expiration reaper
    assert db_runtime.SessionLocal is not None
    with db_runtime.SessionLocal() as db:
        row = (
            db.query(Reservation)
            .filter(Reservation.reservation_id == res_req["reservation_id"])
            .first()
        )
        assert row is not None
        row.expires_at = utcnow() - timedelta(seconds=5)
        db.commit()

    released = client.post("/api/reservations/release-expired").json()
    assert any(r["reservation_id"] == res_req["reservation_id"] for r in released)

    after = client.get("/api/hospitals/HOSP-001").json()
    assert after["available_emergency_beds"] == before["available_emergency_beds"]
    assert after["reserved_emergency_beds"] == 0


def test_websocket_snapshot_and_live_bed_broadcast(client: TestClient) -> None:
    with client.websocket_connect("/ws/hospitals") as ws:
        initial = ws.receive_json()
        assert initial["event"] == "snapshot"
        assert len(initial["data"]["snapshot"]["hospitals"]) >= 10

        # Update beds while WS connected and verify broadcast
        resp = client.patch(
            "/api/hospitals/HOSP-001/beds",
            json={"occupied_beds": 225},
        )
        assert resp.status_code == 200
        event = ws.receive_json()
        assert event["event"] == "bed_update"
        assert event["data"]["hospital"]["hospital_id"] == "HOSP-001"
        assert event["data"]["hospital"]["occupied_beds"] == 225
