from __future__ import annotations

import importlib.util
import logging
import math
import os
import threading
from concurrent.futures import ThreadPoolExecutor, TimeoutError as FuturesTimeoutError
from pathlib import Path
from time import monotonic
from typing import Any, Dict, List, Optional, Tuple

logger = logging.getLogger("suop.rainsafe_bridge")

RAINSAFE_DIR = Path(__file__).resolve().parent.parent.parent / "Mumbai_RainSafe_API"
RAINSAFE_FILE = RAINSAFE_DIR / "app.py"

RISK_SPEED_FACTORS = {
    "Green": 1.00,
    "Yellow": 0.85,
    "Orange": 0.65,
    "Red": 0.45,
}
RISK_SEVERITY_ORDER = {"Green": 0, "Yellow": 1, "Orange": 2, "Red": 3}

_module_lock = threading.Lock()
_rainsafe_module: Any = None
_module_attempted = False

_cache_lock = threading.Lock()
_live_zone_cache: Dict[str, Any] = {"payload": None, "updated_at": 0.0}
BRIDGE_CACHE_TTL_SECONDS = 120.0
BRIDGE_FALLBACK_TTL_SECONDS = 30.0


def _haversine_km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    earth_radius_km = 6371.0088
    phi1, phi2 = math.radians(lat1), math.radians(lat2)
    dphi = math.radians(lat2 - lat1)
    dlambda = math.radians(lon2 - lon1)
    a = (
        math.sin(dphi / 2) ** 2
        + math.cos(phi1) * math.cos(phi2) * math.sin(dlambda / 2) ** 2
    )
    return earth_radius_km * 2 * math.atan2(math.sqrt(a), math.sqrt(1 - a))


def get_rainsafe_module() -> Any:
    """Loads Mumbai_RainSafe_API/app.py once under an isolated module name."""
    global _rainsafe_module, _module_attempted
    with _module_lock:
        if _module_attempted:
            return _rainsafe_module
        _module_attempted = True
        if not RAINSAFE_FILE.exists():
            logger.info("Mumbai_RainSafe_API not found at %s", RAINSAFE_FILE)
            return None
        try:
            spec = importlib.util.spec_from_file_location(
                "mumbai_rainsafe_api", RAINSAFE_FILE
            )
            if spec is None or spec.loader is None:
                return None
            module = importlib.util.module_from_spec(spec)
            spec.loader.exec_module(module)
            _rainsafe_module = module
            logger.info("Loaded Mumbai_RainSafe_API module successfully")
            return _rainsafe_module
        except Exception as exc:
            logger.warning("Failed to load Mumbai_RainSafe_API: %s", exc)
            return None


def get_rainsafe_fastapi_app() -> Any:
    mod = get_rainsafe_module()
    if mod is None:
        return None
    return getattr(mod, "app", None)


def get_zone_risk_report(
    rain_intensity_mm_hr: Optional[float] = None,
    rain_duration_hr: int = 6,
) -> Dict[str, Any]:
    """Returns RainSafe zone risks plus freshness metadata (stale, timestamp, warning)."""
    mod = get_rainsafe_module()
    if mod is None:
        return {
            "zones": [],
            "mode": "unavailable",
            "stale": True,
            "timestamp": None,
            "warning": "Mumbai_RainSafe_API unavailable.",
        }

    if rain_intensity_mm_hr is not None:
        try:
            result_df, exceeded = mod.simulate_rainfall(
                "All", float(rain_intensity_mm_hr), int(rain_duration_hr), 0
            )
            enriched = mod.enrich_results(result_df)
            return {
                "zones": mod.to_records(enriched),
                "mode": "what_if_simulation",
                "stale": False,
                "timestamp": None,
                "warning": None,
                "exceeded_features": exceeded,
            }
        except Exception as exc:
            logger.warning("RainSafe simulation failed: %s", exc)
            return {
                "zones": [],
                "mode": "unavailable",
                "stale": True,
                "timestamp": None,
                "warning": str(exc),
            }

    with _cache_lock:
        now = monotonic()
        cached_payload = _live_zone_cache["payload"]
        if cached_payload is not None:
            ttl = (
                BRIDGE_FALLBACK_TTL_SECONDS
                if cached_payload.get("stale")
                else BRIDGE_CACHE_TTL_SECONDS
            )
            if (now - _live_zone_cache["updated_at"]) < ttl:
                return cached_payload

        # Avoid stalling unit tests waiting on Open-Meteo network calls
        if os.getenv("PYTEST_CURRENT_TEST"):
            fallback = mod.load_json("data/live_dashboard.json")
            report = {
                "zones": list(fallback.get("zones", [])),
                "mode": "live_fallback",
                "stale": True,
                "timestamp": fallback.get("timestamp"),
                "warning": "Live weather unavailable. Showing older data.",
            }
            _live_zone_cache["payload"] = report
            _live_zone_cache["updated_at"] = now
            return report

        payload: Optional[Dict[str, Any]] = None
        try:
            with ThreadPoolExecutor(max_workers=1) as pool:
                future = pool.submit(mod.live)
                payload = future.result(timeout=2.5)
        except FuturesTimeoutError:
            logger.info("RainSafe live weather timed out; using cached fallback data")
        except Exception as exc:
            logger.warning("RainSafe live() call failed: %s", exc)

        if payload is None:
            try:
                fallback = mod.load_json("data/live_dashboard.json")
                payload = {
                    "mode": "live_fallback",
                    "stale": True,
                    "timestamp": fallback.get("timestamp"),
                    "warning": "Live weather unavailable. Showing older data.",
                    "zones": fallback.get("zones", []),
                }
            except Exception:
                return {
                    "zones": [],
                    "mode": "unavailable",
                    "stale": True,
                    "timestamp": None,
                    "warning": "RainSafe fallback data unavailable.",
                }

        report = {
            "zones": list(payload.get("zones", [])),
            "mode": str(payload.get("mode", "live")),
            "stale": bool(payload.get("stale", False)),
            "timestamp": payload.get("timestamp"),
            "warning": payload.get("warning"),
        }
        _live_zone_cache["payload"] = report
        _live_zone_cache["updated_at"] = now
        return report


def get_zone_risks(
    rain_intensity_mm_hr: Optional[float] = None,
    rain_duration_hr: int = 6,
) -> Tuple[List[Dict[str, Any]], str]:
    """Returns RainSafe zone risk dicts + weather mode string."""
    report = get_zone_risk_report(
        rain_intensity_mm_hr=rain_intensity_mm_hr,
        rain_duration_hr=rain_duration_hr,
    )
    return report["zones"], report["mode"]


def find_nearest_zone_risk(
    latitude: float, longitude: float, zone_risks: List[Dict[str, Any]]
) -> Optional[Dict[str, Any]]:
    if not zone_risks:
        return None
    best_zone: Optional[Dict[str, Any]] = None
    best_dist = float("inf")
    for z in zone_risks:
        z_lat = z.get("latitude")
        z_lon = z.get("longitude")
        if z_lat is None or z_lon is None:
            continue
        dist = _haversine_km(latitude, longitude, float(z_lat), float(z_lon))
        if dist < best_dist:
            best_dist = dist
            best_zone = z
    return best_zone


def compute_flood_adjusted_speed(
    base_speed_kmh: float,
    patient_zone: Optional[Dict[str, Any]],
    hospital_zone: Optional[Dict[str, Any]],
) -> Tuple[float, Optional[str], Optional[float], Optional[str]]:
    """Computes effective ambulance speed based on worst RainSafe corridor risk."""
    candidates = [z for z in (patient_zone, hospital_zone) if z is not None]
    if not candidates:
        return base_speed_kmh, None, None, None

    worst = max(
        candidates,
        key=lambda z: (
            RISK_SEVERITY_ORDER.get(str(z.get("risk_level", "Green")), 0),
            float(z.get("WRS", 0.0)),
        ),
    )
    risk_level = str(worst.get("risk_level", "Green"))
    wrs = round(float(worst.get("WRS", 0.0)), 3)
    factor = RISK_SPEED_FACTORS.get(risk_level, 1.0)
    effective_speed = round(max(5.0, base_speed_kmh * factor), 1)
    zone_name = str(worst.get("zone_name", "Unknown"))

    if factor < 1.0:
        note = (
            f"{risk_level} waterlogging risk near {zone_name} (WRS {wrs}) "
            f"reduces speed to {effective_speed} km/h"
        )
    else:
        note = f"Clear corridor near {zone_name} (WRS {wrs})"

    return effective_speed, risk_level, wrs, note
