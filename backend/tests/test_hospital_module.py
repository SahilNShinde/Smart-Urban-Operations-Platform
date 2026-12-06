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
def client(tmp_path: Path, monkeypatch):
    from app.config import get_settings
    monkeypatch.setattr(get_settings(), 'MAPBOX_ACCESS_TOKEN', '')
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
    assert ov["total_hospitals"] == 3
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
    unavailable = client.patch("/api/hospitals/HOSP-001/beds", json={"emergency_status": "Inactive"})
    assert unavailable.status_code == 200
    filtered = client.post("/api/hospitals/rank", json={
        "latitude": 19.12, "longitude": 72.84, "required_specialization": "Neurology",
    }).json()
    assert [r["hospital_id"] for r in filtered["ranked_hospitals"]] == ["HOSP-002"]
    assert filtered["excluded_count"] == 2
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
        assert len(initial["data"]["snapshot"]["hospitals"]) == 3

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


def test_traffic_recommendation_to_confirmed_trip(client, monkeypatch):
    from datetime import datetime, timezone
    from app.models import Hospital
    from app.services import ranking

    # Monday 18:00 IST, a recorded hour for zone 104 -> 471.
    when = datetime(2026, 12, 7, 12, 30, tzinfo=timezone.utc)
    monkeypatch.setattr(ranking, "utcnow", lambda: when)
    with db_runtime.SessionLocal() as db:
        db.query(Hospital).update({Hospital.updated_at: when - timedelta(hours=2)})
        hospital = db.get(Hospital, "HOSP-001")
        hospital.latitude, hospital.longitude = 19.059861, 72.820854
        hospital.updated_at = when
        db.commit()

    preview = client.post("/api/ambulance/recommend-hospital", json={
        "latitude": 19.237581, "longitude": 72.839492, "required_specialization": "Cardiac",
    })
    assert preview.status_code == 200
    assert preview.json()["requires_dispatcher_confirmation"] is True
    incident = client.post("/api/emergencies", json={
        "ambulance_id": "TEST-TRAFFIC", "patient_latitude": 19.237581,
        "patient_longitude": 72.839492, "required_specialization": "Cardiac",
    }).json()
    request_id = incident["request_id"]
    path = f"/api/emergencies/{request_id}/nearest"
    ranked = client.get(path).json()
    assert ranked["selected_hospital_id"] == "HOSP-001"
    first = ranked["ranked_hospitals"][0]
    assert first["eta_minutes"] == 96.36
    assert first["eta_source"] == "2019 historical car traffic"
    assert first["suitability_score"] == pytest.approx(
        .6 * first["score_breakdown"]["eta_score"] +
        .4 * first["score_breakdown"]["capacity_score"], abs=.06
    )
    monkeypatch.setattr(ranking, "utcnow", lambda: when + timedelta(hours=2))
    assert client.get(path).json()["selected_hospital_id"] is None
    monkeypatch.setattr(ranking, "utcnow", lambda: when + timedelta(minutes=60))
    fallback = client.get(path).json()["ranked_hospitals"][0]
    assert fallback["eta_source"] == "Distance-based estimate" and fallback["eta_minutes"] > 0
    monkeypatch.setattr(ranking, "utcnow", lambda: when)
    reservation = client.post("/api/reservations", json={
        "request_id": request_id, "hospital_id": first["hospital_id"],
    }).json()
    gps = "/api/ambulances/TEST-TRAFFIC/location"
    position = {"request_id": request_id, "latitude": 19.21, "longitude": 72.84, "eta_minutes": 31}
    assert client.patch(gps, json=position).status_code == 409
    assert client.post(f"/api/reservations/{reservation['reservation_id']}/accept").status_code == 200
    unit = next(a for a in client.get("/api/ambulances").json() if a["ambulance_id"] == "TEST-TRAFFIC")
    assert unit["eta_minutes"] == first["eta_minutes"]
    assert client.patch(gps, json=position).status_code == 200
    assert client.patch(gps, json={**position, "request_id": "wrong-trip"}).status_code == 409


def test_covered_zone_demo_incident(client, monkeypatch):
    from datetime import datetime, timezone
    from app.services import ranking, traffic

    # Replay the Monday 09:00 IST traffic bucket while bed updates use the current clock.
    slot = datetime(2026, 12, 7, 3, 30, tzinfo=timezone.utc)
    def replay(origin, destination, when, distance_km, speed_kmh):
        return traffic.travel_estimate(origin, destination, slot, distance_km, speed_kmh)
    monkeypatch.setattr(ranking, "travel_estimate", replay)

    incident = client.post("/api/emergencies", json={
        "ambulance_id": "DEMO-104", "patient_latitude": 19.237581,
        "patient_longitude": 72.839492, "required_specialization": "Trauma",
    })
    assert incident.status_code == 201
    request_id = incident.json()["request_id"]

    def results(stage):
        response = client.get(f"/api/emergencies/{request_id}/nearest")
        assert response.status_code == 200
        rows = response.json()["ranked_hospitals"]
        assert all(r["eta_source"] == "2019 historical car traffic" for r in rows)
        print(request_id, stage, [(r["name"], r["eta_minutes"], r["occupancy_rate"],
              r["available_emergency_beds"], r["suitability_score"]) for r in rows])
        return [r["hospital_id"] for r in rows]

    assert results("Original hospital beds") == ["HOSP-003", "HOSP-002", "HOSP-001"]
    path = f"/api/emergencies/{request_id}/nearest"
    morning = client.get(path).json()["ranked_hospitals"]
    slot += timedelta(hours=9)
    evening = client.get(path).json()["ranked_hospitals"]
    assert [r["eta_minutes"] for r in morning] == [12.41, 58.56, 98.41]
    assert [r["eta_minutes"] for r in evening] == [12.48, 77.05, 87.90]
    assert [r["hospital_id"] for r in morning] == [r["hospital_id"] for r in evening]
    assert [r["occupancy_rate"] for r in morning] == [r["occupancy_rate"] for r in evening]
    assert all(a["suitability_score"] != b["suitability_score"] for a, b in zip(morning, evening))
    slot -= timedelta(hours=9)
    change = client.patch("/api/hospitals/HOSP-003/beds", json={"occupied_emergency_beds": 16})
    assert change.status_code == 200
    assert results("Apex ER full") == ["HOSP-002", "HOSP-001"]

    decision = client.get(path).json()
    chosen = decision["selected_hospital_id"]
    assert chosen == "HOSP-002"
    reservation = client.post("/api/reservations", json={
        "request_id": request_id, "hospital_id": chosen,
    })
    assert reservation.status_code == 201
    pending = reservation.json()
    assert pending["status"] == "PENDING" and not pending["bed_confirmed_for_dispatch"]
    reservation_path = f"/api/reservations/{pending['reservation_id']}"
    with client.websocket_connect("/ws/hospitals") as ws:
        assert ws.receive_json()["event"] == "snapshot"
        confirmation = client.post(reservation_path + "/accept")
        assert confirmation.status_code == 200
        event = ws.receive_json()
        assert event["event"] == "reservation_confirmed"
        notice = event["data"]["ambulance_notification"]
        assert (notice["ambulance_id"], notice["hospital_id"], notice["eta_minutes"]) == (
            "DEMO-104", chosen, 58.56)
    def ambulance():
        return next(a for a in client.get("/api/ambulances").json() if a["ambulance_id"] == "DEMO-104")
    unit = ambulance()
    assert (unit["status"], unit["target_hospital_id"], unit["confirmed_bed_code"]) == (
        "EN_ROUTE", chosen, notice["bed_code"])
    assert client.get(f"/api/hospitals/{chosen}").json()["available_emergency_beds"] == 13
    from app.routers import emergencies
    from app.services import reservation_service

    accepted = confirmation.json()
    start = datetime.fromisoformat(accepted["confirmed_at"])
    deadline = datetime.fromisoformat(accepted["expires_at"])
    eta = timedelta(minutes=notice["eta_minutes"])
    handover = timedelta(minutes=20)
    assert deadline == start + eta + handover
    clock = start
    monkeypatch.setattr(reservation_service, "utcnow", lambda: clock)
    monkeypatch.setattr(emergencies, "utcnow", lambda: clock)

    def check_hold(expected_deadline):
        released = client.post("/api/reservations/release-expired")
        assert released.status_code == 200
        assert all(r["reservation_id"] != pending["reservation_id"] for r in released.json())
        hold = next(r for r in client.get("/api/reservations").json()
                    if r["reservation_id"] == pending["reservation_id"])
        assert hold["status"] == "CONFIRMED"
        assert datetime.fromisoformat(hold["expires_at"]) == expected_deadline
        assert client.get(f"/api/hospitals/{chosen}").json()["reserved_emergency_beds"] == 1
        print(f"Kokilaben T+{clock - start}: confirmed; deadline T+{expected_deadline - start}")

    for elapsed in (timedelta(minutes=21), eta - timedelta(seconds=1), eta):
        clock = start + elapsed
        check_hold(deadline)

    # A further 25 minutes of travel takes arrival past the first hold deadline.
    position = {"request_id": request_id, "latitude": 19.14, "longitude": 72.83, "eta_minutes": 25}
    assert client.patch("/api/ambulances/DEMO-104/location", json=position).status_code == 200
    assert ambulance()["eta_minutes"] == 25
    delayed_arrival = clock + timedelta(minutes=25)
    clock = deadline + timedelta(seconds=1)
    check_hold(delayed_arrival + handover)
    clock = delayed_arrival
    check_hold(delayed_arrival + handover)
    assert client.post(reservation_path + "/checkin").json()["status"] == "COMPLETED"
    assert ambulance()["status"] == "AT_HOSPITAL"
    hospital = client.get(f"/api/hospitals/{chosen}").json()
    assert (hospital["occupied_emergency_beds"], hospital["reserved_emergency_beds"]) == (17, 0)


def test_mapbox_traffic_ranking(client, monkeypatch):
    from app.services import ranking

    def routes(latitude, longitude, hospitals):
        assert {h.hospital_id for h in hospitals} == {"HOSP-001", "HOSP-002", "HOSP-003"}
        return {"HOSP-001": None, "HOSP-002": 9.0, "HOSP-003": 30.0}

    monkeypatch.setattr(ranking, "hospital_etas", routes)
    decision = client.post("/api/ambulance/recommend-hospital", json={
        "latitude": 19.237581, "longitude": 72.839492, "required_specialization": "Trauma",
    }).json()
    assert decision["selected_hospital_id"] == "HOSP-002"
    assert [(r["hospital_id"], r["eta_minutes"], r["eta_source"])
            for r in decision["ranked_hospitals"]] == [
        ("HOSP-002", 9.0, "Mapbox driving traffic"), ("HOSP-003", 30.0, "Mapbox driving traffic")]


def test_traffic_live_and_historical_endpoints(client, monkeypatch):
    from app.routers import traffic as traffic_router

    zones = client.get("/api/traffic/zones")
    assert zones.status_code == 200
    assert any(z["id"] == "104" for z in zones.json()["zones"])

    hist = client.get("/api/traffic/analytics?origin=104&destination=584&day=weekdays&hour=9")
    assert hist.status_code == 200
    assert len(hist.json()["hourly"]) == 24

    monkeypatch.setattr(traffic_router, "traffic_durations", lambda _pts: ())
    monkeypatch.setattr(traffic_router, "route_directions", lambda _s, _e: None)
    unavailable = client.get("/api/traffic/live?origin=104&destination=584")
    assert unavailable.status_code == 503

    monkeypatch.setattr(traffic_router, "traffic_durations", lambda pts: tuple(40.0 + i for i in range(len(pts) - 1)))
    monkeypatch.setattr(
        traffic_router,
        "route_directions",
        lambda _s, _e: {
            "geometry": {"type": "LineString", "coordinates": [[72.84, 19.23], [72.84, 19.06]]},
            "distance": 18500.0,
            "eta_minutes": 42.5,
        },
    )
    live = client.get("/api/traffic/live?origin=104&destination=584")
    assert live.status_code == 200
    body = live.json()
    assert body["source"] == "Mapbox driving traffic"
    assert body["route"]["eta_minutes"] == 42.5
    selected = next(c for c in body["comparisons"] if c["id"] == "584")
    assert selected["eta_minutes"] == 42.5
    assert selected["status"] == "estimated"


def test_real_user_workflow_without_demo_seed(tmp_path: Path, monkeypatch):
    from app.config import get_settings

    monkeypatch.setattr(get_settings(), "MAPBOX_ACCESS_TOKEN", "")
    db_file = tmp_path / "live_only.db"
    db_runtime.init(f"sqlite:///{db_file}")
    db_runtime.create_tables()
    db_runtime.demo_mode = False
    db_runtime.demo_reason = None
    monkeypatch.setattr(db_runtime, "init", lambda *_a, **_kw: None)

    app = create_app()
    with TestClient(app) as tc:

        snap = tc.get("/api/hospitals/snapshot").json()
        assert snap["overview"]["demo_mode"] is False
        assert snap["hospitals"] == []
        assert snap["emergencies"] == []

        reg = tc.post("/api/hospitals/register", json={
            "hospital_id": "LIVE-HOSP-1",
            "name": "Live City Care",
            "city": "Mumbai",
            "latitude": 19.12,
            "longitude": 72.84,
            "total_beds": 50,
            "occupied_beds": 20,
            "total_icu_beds": 10,
            "occupied_icu_beds": 2,
            "total_emergency_beds": 10,
            "occupied_emergency_beds": 2,
            "emergency_status": "Active",
            "specializations": ["General Emergency", "Trauma"],
        })
        assert reg.status_code == 201
        assert reg.json()["is_simulated"] is False

        emg = tc.post("/api/emergencies", json={
            "ambulance_id": "MH-02-EMS-01",
            "patient_latitude": 19.13,
            "patient_longitude": 72.845,
            "severity": "High",
            "required_specialization": "Trauma",
            "requires_icu": False,
        })
        assert emg.status_code == 201
        req_id = emg.json()["request_id"]

        nearest = tc.get(f"/api/emergencies/{req_id}/nearest").json()
        assert nearest["selected_hospital_id"] == "LIVE-HOSP-1"

        res = tc.post("/api/reservations", json={"request_id": req_id, "hospital_id": "LIVE-HOSP-1"}).json()
        acc = tc.post(f"/api/reservations/{res['reservation_id']}/accept").json()
        assert acc["status"] == "CONFIRMED"

        gps = tc.patch("/api/ambulances/MH-02-EMS-01/location", json={
            "request_id": req_id, "latitude": 19.125, "longitude": 72.842, "eta_minutes": 6.5,
        })
        assert gps.status_code == 200
        assert gps.json()["eta_minutes"] == 6.5

        done = tc.post(f"/api/reservations/{res['reservation_id']}/checkin").json()
        assert done["status"] == "COMPLETED"


def test_simulation_api_and_websocket(client: TestClient) -> None:
    state = client.get("/api/simulation/state")
    assert state.status_code == 200
    body = state.json()
    assert len(body["geojson"]["features"]) == 9
    assert body["selected_result"]["id"] == "andheri"
    assert body["selected_result"]["risk_level"] == "High"

    with client.websocket_connect("/ws/simulation") as ws:
        init = ws.receive_json()
        assert init["event"] == "simulation_snapshot"
        assert init["data"]["simulation"]["scenario"]["study_area"] == "andheri"

        heavy_long = client.post(
            "/api/simulation/run",
            json={
                "study_area": "andheri",
                "rain_intensity_mmh": 50,
                "duration_hours": 24,
                "custom_total_mm": None,
                "previous_24h_mm": 75,
            },
        )
        assert heavy_long.status_code == 200
        assert heavy_long.json()["selected_result"]["risk_level"] == "Very high"

        event = ws.receive_json()
        assert event["event"] == "simulation_updated"
        assert event["data"]["simulation"]["selected_result"]["risk_level"] == "Very high"

        reset = client.post("/api/simulation/reset")
        assert reset.status_code == 200
        assert reset.json()["selected_result"]["risk_level"] == "High"
        reset_evt = ws.receive_json()
        assert reset_evt["event"] == "simulation_updated"


def test_platform_status_and_assistant_integration(client: TestClient) -> None:
    status_res = client.get("/api/platform/status")
    assert status_res.status_code == 200
    status_body = status_res.json()
    assert status_body["status"] == "ok"
    apis = status_body["apis"]
    assert apis["hospitals"]["status"] == "connected"
    assert apis["traffic"]["zones_count"] >= 5
    assert apis["eta_models"]["historical_borivali_bandra"] is True
    assert apis["eta_models"]["synthetic_ambulance_rain_model"] is True
    assert isinstance(apis["assistant"]["gemini_configured"], bool)
    assert "AQ." not in status_res.text

    route_q = client.post(
        "/api/assistant/query",
        json={"query": "Which route should an ambulance take to the nearest hospital?"},
    )
    assert route_q.status_code == 200
    route_body = route_q.json()
    assert route_body["engine"] in ("gemini", "live-telemetry")
    assert "AQ." not in route_q.text
    assert "Hospitals API" in route_body["apis_queried"]
    assert "Traffic Analytics API" in route_body["apis_queried"]
    assert len(route_body["metrics"]) >= 1
    assert any(lnk["href"] == "/emergency-routes" for lnk in route_body["links"])

    rain_q = client.post(
        "/api/assistant/query",
        json={
            "query": "What happens if rainfall increases by 50% in Andheri?",
            "history": [{"role": "user", "text": "Show status"}],
        },
    )
    assert rain_q.status_code == 200
    rain_body = rain_q.json()
    assert "What-If Rainfall Simulator API" in rain_body["apis_queried"]
    assert "RainSafe Flood API" in rain_body["apis_queried"]
    assert "Andheri" in rain_body["answer"]

    from app.services.gemini_assistant import SlidingWindowRateLimiter

    limiter = SlidingWindowRateLimiter(max_requests=2, window_seconds=60.0)
    assert limiter.allow("127.0.0.1") is True
    assert limiter.allow("127.0.0.1") is True
    assert limiter.allow("127.0.0.1") is False
