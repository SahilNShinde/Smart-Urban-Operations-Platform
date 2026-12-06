from __future__ import annotations

import json
import math
import threading
import time
from datetime import datetime, timezone
from typing import Any, Dict, List, Literal, Optional
from urllib.error import URLError
from urllib.request import urlopen

from pydantic import BaseModel, Field

from app.services.mapbox import route_directions, traffic_durations
from app.services.traffic import IST, historical_eta

RiskLevel = Literal["Low", "Moderate", "High", "Very high", "Not simulated", "No data"]

STUDY_AREAS: List[Dict[str, Any]] = [
    {
        "id": "borivali",
        "name": "Borivali",
        "corridor_label": "Link Road & Gorai Creek",
        "center": [72.850, 19.229],
        "drainage_factor": 0.72,
        "elevation_m": 6.5,
        "terrain_note": "Higher northern ridge near National Park drains toward Gorai Creek, with localized Link Road dips.",
        "coordinates": [[[72.834, 19.216], [72.866, 19.216], [72.868, 19.242], [72.832, 19.242], [72.834, 19.216]]],
    },
    {
        "id": "kandivali",
        "name": "Kandivali",
        "corridor_label": "Poisar River & Charkop",
        "center": [72.8455, 19.205],
        "drainage_factor": 0.80,
        "elevation_m": 5.2,
        "terrain_note": "Poisar River outfall slows during high tide, increasing runoff retention across Charkop and SV Road.",
        "coordinates": [[[72.828, 19.194], [72.863, 19.194], [72.866, 19.216], [72.834, 19.216], [72.828, 19.194]]],
    },
    {
        "id": "malad",
        "name": "Malad",
        "corridor_label": "Malad Creek & Malad Subway",
        "center": [72.842, 19.183],
        "drainage_factor": 0.85,
        "elevation_m": 4.8,
        "terrain_note": "Low-lying Malad Subway and creek-side stormwater channels saturate quickly under sustained rainfall.",
        "coordinates": [[[72.825, 19.172], [72.860, 19.172], [72.863, 19.194], [72.828, 19.194], [72.825, 19.172]]],
    },
    {
        "id": "goregaon",
        "name": "Goregaon",
        "corridor_label": "Oshiwara & SV Road",
        "center": [72.8435, 19.1605],
        "drainage_factor": 0.78,
        "elevation_m": 5.8,
        "terrain_note": "Oshiwara Nalla tributaries carry fast eastern runoff across low pockets near SV Road.",
        "coordinates": [[[72.826, 19.149], [72.861, 19.149], [72.860, 19.172], [72.825, 19.172], [72.826, 19.149]]],
    },
    {
        "id": "jogeshwari",
        "name": "Jogeshwari",
        "corridor_label": "JVLR & Mogra Nalla",
        "center": [72.842, 19.1385],
        "drainage_factor": 0.82,
        "elevation_m": 5.4,
        "terrain_note": "Mogra Nalla catchment converges around Jogeshwari West, raising surface pooling during intense spells.",
        "coordinates": [[[72.823, 19.128], [72.859, 19.128], [72.861, 19.149], [72.826, 19.149], [72.823, 19.128]]],
    },
    {
        "id": "andheri",
        "name": "Andheri",
        "corridor_label": "Andheri Subway & Veera Desai",
        "center": [72.839, 19.1175],
        "drainage_factor": 0.94,
        "elevation_m": 3.4,
        "terrain_note": "Rainfall is assessed alongside local terrain and mapped drainage characteristics around Andheri Subway.",
        "coordinates": [[[72.820, 19.107], [72.858, 19.107], [72.859, 19.128], [72.823, 19.128], [72.820, 19.107]]],
    },
    {
        "id": "vile_parle",
        "name": "Vile Parle",
        "corridor_label": "Milan Subway & Juhu",
        "center": [72.8415, 19.0985],
        "drainage_factor": 0.90,
        "elevation_m": 3.8,
        "terrain_note": "Flat coastal gradient near Juhu and Milan Subway limits gravity drainage when previous rainfall is high.",
        "coordinates": [[[72.824, 19.090], [72.857, 19.090], [72.858, 19.107], [72.820, 19.107], [72.824, 19.090]]],
    },
    {
        "id": "santacruz",
        "name": "Santacruz",
        "corridor_label": "Vakola Nalla & SV Road",
        "center": [72.840, 19.080],
        "drainage_factor": 0.88,
        "elevation_m": 4.1,
        "terrain_note": "Vakola Nalla and Mithi basin backwater slow discharge during multi-hour monsoon spells.",
        "coordinates": [[[72.823, 19.070], [72.855, 19.070], [72.857, 19.090], [72.824, 19.090], [72.823, 19.070]]],
    },
    {
        "id": "bandra",
        "name": "Bandra",
        "corridor_label": "Mithi Estuary & Carter Road",
        "center": [72.836, 19.058],
        "drainage_factor": 0.76,
        "elevation_m": 5.0,
        "terrain_note": "Coastal outfalls drain directly to the Arabian Sea, though Mithi estuary pockets experience moderate pooling.",
        "coordinates": [[[72.819, 19.046], [72.851, 19.046], [72.855, 19.070], [72.823, 19.070], [72.819, 19.046]]],
    },
]

AREA_BY_ID = {area["id"]: area for area in STUDY_AREAS}


class SimulationRunRequest(BaseModel):
    study_area: str = Field(default="andheri")
    rain_intensity_mmh: float = Field(default=30.0, ge=0.0, le=300.0)
    duration_hours: int = Field(default=3, ge=1, le=24)
    custom_total_mm: Optional[float] = Field(default=None, ge=0.0, le=2000.0)
    previous_24h_mm: float = Field(default=40.0, ge=0.0, le=500.0)


def _risk_from_score(score: float) -> tuple[RiskLevel, str]:
    if score >= 78.0:
        return (
            "Very high",
            "Avoid flooded underpasses and defer non-essential travel. Monitor BMC & emergency advisories.",
        )
    if score >= 55.0:
        return (
            "High",
            "Consider postponing unnecessary travel. Check official advisories before leaving.",
        )
    if score >= 28.0:
        return (
            "Moderate",
            "Expect slower arterial movement and localized ponding at low-lying junctions.",
        )
    return (
        "Low",
        "Routine monsoon drainage expected. Watch for localized puddles on narrow side streets.",
    )


def _corridor_traffic_snapshot() -> Dict[str, Any]:
    """Queries Mapbox driving-traffic durations along the Western Mumbai study corridor."""
    borivali = tuple(AREA_BY_ID["borivali"]["center"])
    bandra = tuple(AREA_BY_ID["bandra"]["center"])
    andheri = tuple(AREA_BY_ID["andheri"]["center"])

    route = route_directions(borivali, bandra)
    sample_points = (andheri, *(tuple(a["center"]) for a in STUDY_AREAS if a["id"] != "andheri"))
    durations = traffic_durations(sample_points)

    if route is None and not durations:
        now_ist = datetime.now(timezone.utc).astimezone(IST)
        day_type = "weekends" if now_ist.weekday() >= 5 else "weekdays"
        baseline_eta = historical_eta("104", "584", day_type, now_ist.hour)
        if baseline_eta is None:
            baseline_eta = historical_eta("104", "584", "weekdays", 9)
        return {
            "source": "Historical Borivali–Bandra corridor baseline",
            "mapbox_live": False,
            "corridor_eta_minutes": baseline_eta,
            "corridor_distance_km": 21.4 if baseline_eta is not None else None,
            "checked_at": datetime.now(timezone.utc).isoformat(),
        }

    return {
        "source": "Mapbox driving traffic",
        "mapbox_live": True,
        "corridor_eta_minutes": route["eta_minutes"] if route else None,
        "corridor_distance_km": round(route["distance"] / 1000.0, 1) if route else None,
        "checked_at": datetime.now(timezone.utc).isoformat(),
    }


def fetch_live_mumbai_weather() -> Dict[str, Any]:
    """Fetches real-time Mumbai rainfall telemetry from Open-Meteo."""
    url = (
        "https://api.open-meteo.com/v1/forecast"
        "?latitude=19.1136&longitude=72.8697"
        "&current=temperature_2m,precipitation,rain,relative_humidity_2m"
        "&hourly=rain&past_days=1&forecast_days=1&timezone=Asia%2FKolkata"
    )
    try:
        with urlopen(url, timeout=4) as response:
            data = json.load(response)
        current = data.get("current", {})
        hourly_rain = [v for v in (data.get("hourly", {}).get("rain") or [])[:24] if isinstance(v, (int, float))]
        past_24h_mm = round(sum(hourly_rain), 1) if hourly_rain else 0.0
        current_mmh = round(float(current.get("rain") or current.get("precipitation") or 0.0), 1)
        return {
            "available": True,
            "source": "Open-Meteo Mumbai Live",
            "rain_mmh": current_mmh,
            "past_24h_mm": past_24h_mm,
            "temperature_c": current.get("temperature_2m"),
            "humidity_pct": current.get("relative_humidity_2m"),
            "observed_at": datetime.now(timezone.utc).isoformat(),
        }
    except (OSError, URLError, ValueError, KeyError, TypeError):
        return {
            "available": False,
            "source": "Live weather feed unavailable",
            "rain_mmh": None,
            "past_24h_mm": None,
            "temperature_c": None,
            "humidity_pct": None,
            "observed_at": datetime.now(timezone.utc).isoformat(),
        }


def compute_simulation(req: SimulationRunRequest) -> Dict[str, Any]:
    area_id = req.study_area if req.study_area in AREA_BY_ID else "andheri"
    duration = req.duration_hours
    if req.custom_total_mm is not None:
        total_mm = round(req.custom_total_mm, 2)
        intensity_mmh = round(total_mm / duration, 2)
    else:
        intensity_mmh = round(req.rain_intensity_mmh, 2)
        total_mm = round(intensity_mmh * duration, 2)

    prev_mm = round(req.previous_24h_mm, 2)
    effective_mm = total_mm + 0.45 * prev_mm
    traffic = _corridor_traffic_snapshot()

    features: List[Dict[str, Any]] = []
    area_results: Dict[str, Dict[str, Any]] = {}

    for area in STUDY_AREAS:
        drain = area["drainage_factor"]
        # Hydrological runoff curve calibrated so 90mm (30mm/h x 3h) + 40mm prev in Andheri -> High risk
        volume_term = 58.0 * (1.0 - math.exp(-effective_mm / 105.0))
        intensity_term = 42.0 * (1.0 - math.exp(-intensity_mmh / 32.0))
        raw_score = (volume_term + intensity_term) * drain + (prev_mm * 0.08 * drain)
        score = round(max(0.0, min(100.0, raw_score)), 1)
        if total_mm <= 0 and prev_mm <= 0:
            score = 0.0

        risk_level, precautions = _risk_from_score(score)
        waterlogging_cm = round(max(0.0, (score / 100.0) ** 1.45 * 48.0), 1)
        drainage_load_pct = min(140, round(score * 1.15))
        delay_multiplier = round(1.0 + (score / 100.0) * 0.65, 2)
        base_eta = traffic.get("corridor_eta_minutes")
        projected_eta = round(base_eta * delay_multiplier, 1) if base_eta is not None else None

        result = {
            "id": area["id"],
            "name": area["name"],
            "corridor_label": area["corridor_label"],
            "center": area["center"],
            "elevation_m": area["elevation_m"],
            "risk_level": risk_level,
            "risk_score": score,
            "estimated_waterlogging_cm": waterlogging_cm,
            "drainage_load_pct": drainage_load_pct,
            "delay_multiplier": delay_multiplier,
            "projected_corridor_eta_minutes": projected_eta,
            "why_estimate": area["terrain_note"],
            "precautions": precautions,
        }
        area_results[area["id"]] = result
        features.append(
            {
                "type": "Feature",
                "id": area["id"],
                "properties": {
                    **result,
                    "selected": area["id"] == area_id,
                },
                "geometry": {
                    "type": "Polygon",
                    "coordinates": area["coordinates"],
                },
            }
        )

    return {
        "scenario": {
            "study_area": area_id,
            "rain_intensity_mmh": intensity_mmh,
            "rainfall_risk": ("No risk" if intensity_mmh == 0 else "Low risk" if intensity_mmh <= 5
                              else "Medium risk" if intensity_mmh <= 15 else "High risk"),
            "duration_hours": duration,
            "total_mm": total_mm,
            "is_custom": req.custom_total_mm is not None,
            "previous_24h_mm": prev_mm,
        },
        "selected_result": area_results[area_id],
        "areas": area_results,
        "geojson": {
            "type": "FeatureCollection",
            "features": features,
        },
        "traffic": traffic,
        "simulated_at": datetime.now(timezone.utc).isoformat(),
    }


class SimulationStateStore:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._latest: Optional[Dict[str, Any]] = None
        self._last_weather: Optional[Dict[str, Any]] = None
        self._weather_fetched_at = 0.0

    def get_state(self) -> Dict[str, Any]:
        with self._lock:
            if self._latest is None:
                self._latest = compute_simulation(SimulationRunRequest())
            return self._latest

    def run(self, req: SimulationRunRequest) -> Dict[str, Any]:
        state = compute_simulation(req)
        with self._lock:
            self._latest = state
            return state

    def reset(self) -> Dict[str, Any]:
        return self.run(SimulationRunRequest())

    def get_live_weather(self) -> Dict[str, Any]:
        now = time.monotonic()
        with self._lock:
            if self._last_weather is not None:
                ttl = 60.0 if self._last_weather.get("available") else 10.0
                if (now - self._weather_fetched_at) < ttl:
                    return self._last_weather
        weather = fetch_live_mumbai_weather()
        with self._lock:
            self._last_weather = weather
            self._weather_fetched_at = time.monotonic()
            return weather


simulation_store = SimulationStateStore()
