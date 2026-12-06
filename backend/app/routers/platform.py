"""Unified cross-API Platform Status and Operations AI Assistant router."""
from __future__ import annotations

import json
import logging
import re
from datetime import datetime, timezone
from functools import lru_cache
from pathlib import Path
from typing import Any, Dict, List, Literal, Optional

from fastapi import APIRouter, Depends, HTTPException, Request, status
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session
from starlette.concurrency import run_in_threadpool

from app.config import get_settings
from app.database import db_runtime, get_db
from app.models import Hospital
from app.schemas import HospitalRankRequest
from app.services.flood_simulation import (
    AREA_BY_ID,
    SimulationRunRequest,
    compute_simulation,
    simulation_store,
)
from app.services.gemini_assistant import (
    assistant_rate_limiter,
    generate_gemini_reply,
    is_gemini_configured,
)
from app.services.hospital_service import get_overview_stats
from app.services.mapbox import route_directions
from app.services.rainsafe_bridge import (
    find_nearest_zone_risk,
    get_zone_risk_report,
)
from app.services.ranking import rank_hospitals
from app.services.reservation_service import release_expired_reservations
from app.services.traffic import IST, historical_eta, traffic_data

logger = logging.getLogger("suop.platform")

router = APIRouter(prefix="/api", tags=["Platform & Assistant"])

AMBULANCE_ETA_MODEL_PATH = (
    Path(__file__).resolve().parents[3] / "ambulance" / "ambulance-eta-model.json"
)


@lru_cache(maxsize=1)
def load_ambulance_eta_model() -> Optional[Dict[str, Any]]:
    if not AMBULANCE_ETA_MODEL_PATH.exists():
        return None
    try:
        return json.loads(AMBULANCE_ETA_MODEL_PATH.read_text(encoding="utf-8"))
    except Exception as exc:
        logger.warning("Failed to load ambulance-eta-model.json: %s", exc)
        return None


def estimate_weather_traffic_eta(
    distance_km: float, traffic_severity: float, rain_severity: float
) -> Optional[float]:
    """Evaluates the linear interaction model from ambulance/ambulance-eta-model.json."""
    model = load_ambulance_eta_model()
    if not model:
        return None
    coeffs = model.get("coefficients")
    if not isinstance(coeffs, list) or len(coeffs) != 5:
        return None
    d = max(0.5, min(20.0, float(distance_km)))
    t = max(0.0, min(1.0, float(traffic_severity)))
    r = max(0.0, min(1.0, float(rain_severity)))
    features = [1.0, d, d * t, d * r, d * t * r]
    raw = sum(float(c) * f for c, f in zip(coeffs, features))
    return round(max(0.5, raw), 1)


def _current_corridor_eta() -> Dict[str, Any]:
    now_ist = datetime.now(timezone.utc).astimezone(IST)
    day_type = "weekends" if now_ist.weekday() >= 5 else "weekdays"
    hist = historical_eta("104", "584", day_type, now_ist.hour)
    if hist is None:
        hist = historical_eta("104", "584", "weekdays", 9)

    settings = get_settings()
    mapbox_route = None
    if settings.MAPBOX_ACCESS_TOKEN:
        borivali = tuple(AREA_BY_ID["borivali"]["center"])
        bandra = tuple(AREA_BY_ID["bandra"]["center"])
        mapbox_route = route_directions(borivali, bandra)

    return {
        "historical_eta_min": hist,
        "mapbox_live": mapbox_route is not None,
        "live_eta_min": mapbox_route["eta_minutes"] if mapbox_route else None,
        "distance_km": round(mapbox_route["distance"] / 1000.0, 1)
        if mapbox_route
        else 21.4,
    }


def _collect_platform_status(db: Session) -> Dict[str, Any]:
    release_expired_reservations(db)
    overview = get_overview_stats(db)
    flood_report = get_zone_risk_report()
    live_weather = simulation_store.get_live_weather()
    sim_state = simulation_store.get_state()
    zones, pairs, _, _ = traffic_data()
    corridor = _current_corridor_eta()
    eta_model = load_ambulance_eta_model()

    risk_counts: Dict[str, int] = {"Green": 0, "Yellow": 0, "Orange": 0, "Red": 0}
    for z in flood_report.get("zones", []):
        lvl = str(z.get("risk_level", "Green"))
        if lvl in risk_counts:
            risk_counts[lvl] += 1

    flood_mode = flood_report.get("mode", "unavailable")
    flood_status = (
        "unavailable"
        if flood_mode == "unavailable"
        else ("degraded" if flood_report.get("stale") else "connected")
    )

    return {
        "status": "ok",
        "checked_at": datetime.now(timezone.utc).isoformat(),
        "apis": {
            "hospitals": {
                "status": "connected",
                "storage_backend": (
                    "postgresql+postgis"
                    if db_runtime.is_postgis
                    else "sqlite-demo-fallback"
                ),
                "postgis_enabled": db_runtime.is_postgis,
                "demo_mode": db_runtime.demo_mode,
                "total_hospitals": overview.total_hospitals,
                "ready_hospitals": overview.active_hospitals,
                "available_emergency_beds": overview.available_emergency_beds,
                "available_icu_beds": overview.available_icu_beds,
                "active_emergencies": overview.emergency_requests,
                "active_reservations": overview.pending_reservations + overview.confirmed_reservations,
            },
            "flood_weather": {
                "status": flood_status,
                "weather_mode": flood_mode,
                "stale": bool(flood_report.get("stale", False)),
                "timestamp": flood_report.get("timestamp"),
                "warning": flood_report.get("warning"),
                "zone_count": len(flood_report.get("zones", [])),
                "risk_counts": risk_counts,
                "open_meteo_live": live_weather,
            },
            "traffic": {
                "status": "connected",
                "zones_count": len(zones),
                "corridor_pairs": len(pairs),
                "mapbox_live": corridor["mapbox_live"],
                "sample_borivali_bandra_eta_min": (
                    corridor["live_eta_min"]
                    if corridor["live_eta_min"] is not None
                    else corridor["historical_eta_min"]
                ),
            },
            "simulation": {
                "status": "connected",
                "study_area": sim_state["scenario"]["study_area"],
                "rain_intensity_mmh": sim_state["scenario"]["rain_intensity_mmh"],
                "risk_level": sim_state["selected_result"]["risk_level"],
                "projected_corridor_eta_minutes": sim_state["selected_result"].get(
                    "projected_corridor_eta_minutes"
                ),
                "corridor_eta_baseline_minutes": sim_state["traffic"].get(
                    "corridor_eta_minutes"
                ),
            },
            "eta_models": {
                "historical_borivali_bandra": len(pairs) > 0,
                "synthetic_ambulance_rain_model": eta_model is not None,
            },
            "assistant": {
                "status": "connected",
                "gemini_configured": is_gemini_configured(),
                "model": get_settings().GEMINI_MODEL if is_gemini_configured() else None,
            },
        },
    }


@router.get("/platform/status")
async def get_platform_status(db: Session = Depends(get_db)) -> Dict[str, Any]:
    """Unified health and live telemetry summary across all SUOP backend APIs."""
    return await run_in_threadpool(_collect_platform_status, db)


class AssistantHistoryTurn(BaseModel):
    role: Literal["user", "assistant"]
    text: str = Field(..., min_length=1, max_length=1000)


class AssistantQueryRequest(BaseModel):
    query: str = Field(..., min_length=1, max_length=500)
    latitude: float = Field(default=19.1136, ge=-90.0, le=90.0)
    longitude: float = Field(default=72.8697, ge=-180.0, le=180.0)
    history: List[AssistantHistoryTurn] = Field(default_factory=list, max_length=10)


class AssistantMetric(BaseModel):
    label: str
    value: str
    tone: Literal["green", "yellow", "red", "blue"] = "blue"


class AssistantLink(BaseModel):
    label: str
    href: str


class AssistantQueryResponse(BaseModel):
    query: str
    answer: str
    engine: Literal["gemini", "live-telemetry"] = "live-telemetry"
    model: Optional[str] = None
    apis_queried: List[str]
    metrics: List[AssistantMetric]
    links: List[AssistantLink]
    generated_at: datetime


def _extract_study_area(q: str) -> str:
    for area_id, area in AREA_BY_ID.items():
        if area["name"].lower() in q or area_id.replace("_", " ") in q:
            return area_id
    return "andheri"


def _run_assistant_query(
    db: Session, payload: AssistantQueryRequest
) -> AssistantQueryResponse:
    q = payload.query.strip().lower()
    release_expired_reservations(db)

    wants_hospital = any(
        k in q
        for k in (
            "hospital",
            "bed",
            "icu",
            "nearest",
            "medical",
            "lilavati",
            "kokilaben",
            "apex",
            "admit",
        )
    )
    wants_route = any(
        k in q
        for k in ("ambulance", "route", "dispatch", "emergency", "traffic", "eta", "road")
    )
    wants_flood = any(
        k in q
        for k in (
            "flood",
            "rain",
            "rainfall",
            "weather",
            "waterlog",
            "monsoon",
            "increase",
            "simulate",
            "scenario",
            "forecast",
            "mm",
        )
    )
    is_general = not (wants_hospital or wants_route or wants_flood)

    apis_queried: List[str] = []
    metrics: List[AssistantMetric] = []
    links: List[AssistantLink] = []
    answer_parts: List[str] = []

    flood_report = get_zone_risk_report()
    live_weather = simulation_store.get_live_weather()
    overview = get_overview_stats(db)
    corridor = _current_corridor_eta()

    if wants_hospital or wants_route or is_general:
        apis_queried.extend(["Hospitals API", "Emergency Dispatch & Ranking API"])
        requires_icu = "icu" in q
        ranking = rank_hospitals(
            db,
            HospitalRankRequest(
                latitude=payload.latitude,
                longitude=payload.longitude,
                required_specialization="General Emergency",
                requires_icu=requires_icu,
                max_distance_km=50.0,
                limit=3,
            ),
        )
        best = ranking.ranked_hospitals[0] if ranking.ranked_hospitals else None
        if best:
            hosp_obj = db.get(Hospital, best.hospital_id)
            nearest_zone = (
                find_nearest_zone_risk(
                    hosp_obj.latitude, hosp_obj.longitude, flood_report.get("zones", [])
                )
                if hosp_obj
                else None
            )
            rain_score = (
                min(1.0, float(nearest_zone.get("WRS", 0.0)))
                if nearest_zone
                else 0.15
            )
            weather_eta = estimate_weather_traffic_eta(
                best.distance_km, 0.55, rain_score
            )
            zone_note = (
                f" Nearest flood zone is {nearest_zone['zone_name']} ({nearest_zone.get('risk_label') or nearest_zone.get('risk_level')})."
                if nearest_zone
                else ""
            )
            eta_note = (
                f" Weather-adjusted ambulance ETA is ~{weather_eta} min."
                if weather_eta is not None
                else ""
            )
            answer_parts.append(
                f"Top recommended facility: {best.name} — {best.available_emergency_beds} ER beds and "
                f"{best.available_icu_beds} ICU beds open, {best.distance_km} km away "
                f"(estimated travel {best.eta_minutes} min via {best.eta_source})."
                f"{eta_note}{zone_note}"
            )
            metrics.append(
                AssistantMetric(
                    label="Top Hospital",
                    value=f"{best.name} ({best.eta_minutes}m)",
                    tone="green",
                )
            )
        else:
            answer_parts.append(
                f"Currently {overview.active_hospitals}/{overview.total_hospitals} monitored hospitals are active "
                f"with {overview.available_emergency_beds} ER beds and {overview.available_icu_beds} ICU beds free."
            )
        metrics.append(
            AssistantMetric(
                label="Free ER / ICU Beds",
                value=f"{overview.available_emergency_beds} ER · {overview.available_icu_beds} ICU",
                tone="green" if overview.available_emergency_beds > 0 else "red",
            )
        )
        links.extend(
            [
                AssistantLink(label="Hospital Dashboard", href="/hospitals"),
                AssistantLink(label="Ambulance Dispatch", href="/emergency-routes"),
            ]
        )

    if wants_route or is_general:
        apis_queried.extend(["Traffic Analytics API", "Ambulance ETA Model"])
        eta_val = (
            corridor["live_eta_min"]
            if corridor["live_eta_min"] is not None
            else corridor["historical_eta_min"]
        )
        source_text = (
            "Mapbox live traffic"
            if corridor["mapbox_live"]
            else "2019 Borivali–Bandra corridor model"
        )
        if eta_val is not None:
            answer_parts.append(
                f"Borivali–Bandra corridor travel time is currently {eta_val} min ({source_text})."
            )
            metrics.append(
                AssistantMetric(
                    label="Borivali–Bandra ETA",
                    value=f"{eta_val} min",
                    tone="yellow" if eta_val > 45 else "green",
                )
            )
        links.append(AssistantLink(label="Traffic Analytics", href="/traffic"))

    if wants_flood or is_general:
        apis_queried.extend(["RainSafe Flood API", "Open-Meteo Live Weather"])
        zones_list = flood_report.get("zones", [])
        alert_zones = [
            z for z in zones_list if z.get("risk_level") in ("Orange", "Red")
        ]
        caution_zones = [
            z for z in zones_list if z.get("risk_level") == "Yellow"
        ]
        rain_now = (
            live_weather.get("rain_mmh")
            if live_weather.get("available")
            else None
        )
        temp_now = (
            live_weather.get("temperature_c")
            if live_weather.get("available")
            else None
        )
        weather_desc = (
            f"Live Mumbai weather: {rain_now} mm/h rain, {temp_now}°C."
            if rain_now is not None
            else f"RainSafe flood telemetry mode: {flood_report.get('weather_mode', 'live')}."
        )
        if alert_zones:
            top_names = ", ".join(z["zone_name"] for z in alert_zones[:3])
            answer_parts.append(
                f"{weather_desc} Elevated flood alert in {len(alert_zones)} zone(s): {top_names}."
            )
        else:
            answer_parts.append(
                f"{weather_desc} {len(alert_zones)} high-risk and {len(caution_zones)} caution flood zones out of {len(zones_list)} monitored neighborhoods."
            )

        metrics.append(
            AssistantMetric(
                label="Flood Alert Zones",
                value=f"{len(alert_zones)} high · {len(caution_zones)} caution",
                tone="red" if alert_zones else ("yellow" if caution_zones else "green"),
            )
        )
        links.append(AssistantLink(label="Flood & Weather Watch", href="/flood-weather"))

        # Handle What-If rainfall simulation questions dynamically
        is_what_if = any(
            k in q for k in ("increase", "what if", "simulate", "scenario", "mm")
        )
        if is_what_if:
            apis_queried.append("What-If Rainfall Simulator API")
            base_rain = rain_now if (rain_now is not None and rain_now > 2.0) else 20.0
            pct_match = re.search(r"(\d+(?:\.\d+)?)\s*%", q)
            mm_match = re.search(r"(\d+(?:\.\d+)?)\s*mm", q)
            if mm_match:
                sim_intensity = min(300.0, float(mm_match.group(1)))
            elif pct_match:
                factor = 1.0 + (float(pct_match.group(1)) / 100.0)
                sim_intensity = round(min(300.0, base_rain * factor), 1)
            else:
                sim_intensity = 30.0

            area_id = _extract_study_area(q)
            sim = compute_simulation(
                SimulationRunRequest(
                    study_area=area_id,
                    rain_intensity_mmh=sim_intensity,
                    duration_hours=3,
                    previous_24h_mm=float(live_weather.get("past_24h_mm") or 40.0),
                )
            )
            sel = sim["selected_result"]
            answer_parts.append(
                f"What-If simulation ({sim_intensity} mm/h for 3h in {sel['name']}): "
                f"{sel['risk_level']} flood risk (score {sel['risk_score']}/100, "
                f"~{sel['estimated_waterlogging_cm']} cm pooling, {sel['delay_multiplier']}x corridor slowdown)."
            )
            links.append(AssistantLink(label="Rainfall Simulator", href="/simulation"))

    # Deduplicate while preserving order
    unique_apis = list(dict.fromkeys(apis_queried))
    seen_hrefs = set()
    unique_links: List[AssistantLink] = []
    for item in links:
        if item.href not in seen_hrefs:
            seen_hrefs.add(item.href)
            unique_links.append(item)

    deterministic_answer = " ".join(answer_parts)
    flood_zones = flood_report.get("zones", [])
    risky_summary = [
        {
            "zone": z.get("zone_name"),
            "risk": z.get("risk_level"),
            "wrs": round(float(z.get("WRS", 0.0)), 2),
        }
        for z in flood_zones
        if z.get("risk_level") != "Green"
    ][:6]

    live_context = {
        "hospitals_overview": {
            "total_hospitals": overview.total_hospitals,
            "active_hospitals": overview.active_hospitals,
            "available_emergency_beds": overview.available_emergency_beds,
            "available_icu_beds": overview.available_icu_beds,
            "emergency_requests": overview.emergency_requests,
        },
        "corridor_traffic": corridor,
        "live_weather": live_weather,
        "rainsafe_mode": flood_report.get("weather_mode"),
        "rainsafe_stale": flood_report.get("stale"),
        "elevated_flood_zones": risky_summary,
        "computed_summary": deterministic_answer,
    }

    history_turns = [{"role": h.role, "text": h.text} for h in payload.history]
    gemini_text, model_used = generate_gemini_reply(
        payload.query, live_context, history=history_turns
    )

    if gemini_text:
        final_answer = gemini_text
        engine: Literal["gemini", "live-telemetry"] = "gemini"
        if "Google Gemini AI" not in unique_apis:
            unique_apis.insert(0, "Google Gemini AI")
    else:
        final_answer = deterministic_answer
        engine = "live-telemetry"

    return AssistantQueryResponse(
        query=payload.query,
        answer=final_answer,
        engine=engine,
        model=model_used,
        apis_queried=unique_apis,
        metrics=metrics[:4],
        links=unique_links,
        generated_at=datetime.now(timezone.utc),
    )


@router.post("/assistant/query", response_model=AssistantQueryResponse)
async def query_assistant(
    payload: AssistantQueryRequest,
    request: Request,
    db: Session = Depends(get_db),
) -> AssistantQueryResponse:
    """Answers live city operations questions using Gemini grounded in all integrated SUOP APIs."""
    client_host = request.client.host if request.client else "unknown"
    if not assistant_rate_limiter.allow(client_host):
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Rate limit exceeded. Please wait before sending another assistant query.",
        )
    return await run_in_threadpool(_run_assistant_query, db, payload)
