"""Traffic-aware route durations for the hospital decision engine."""
import json
import math
import time
from functools import lru_cache
from http.client import HTTPException
from urllib.parse import urlencode
from urllib.request import urlopen

from app.config import get_settings


@lru_cache(maxsize=128)
def _durations(points, token, minute):
    coordinates = ";".join(f"{lon:.6f},{lat:.6f}" for lon, lat in points)
    params = urlencode({"sources": "0", "destinations": "all", "access_token": token})
    url = f"https://api.mapbox.com/directions-matrix/v1/mapbox/driving-traffic/{coordinates}?{params}"
    try:
        with urlopen(url, timeout=3) as response:
            data = json.load(response)
        if data.get("code") == "NoRoute":
            return (None,) * (len(points) - 1)
        if data.get("code") != "Ok":
            return ()
        row, = data["durations"]
        if len(row) != len(points):
            return ()
        minutes = []
        for seconds in row[1:]:
            if seconds is not None and (not math.isfinite(seconds) or seconds < 0):
                return ()
            minutes.append(None if seconds is None else round(seconds / 60, 2))
        return tuple(minutes)
    except (OSError, HTTPException, ValueError, KeyError, TypeError):
        return ()


def hospital_etas(latitude, longitude, hospitals):
    token = get_settings().MAPBOX_ACCESS_TOKEN
    result = {}
    if token:
        for start in range(0, len(hospitals), 9):
            batch = hospitals[start:start + 9]
            points = ((longitude, latitude), *((h.longitude, h.latitude) for h in batch))
            minutes = _durations(points, token, int(time.monotonic() // 60))
            if len(minutes) == len(batch):
                result.update((h.hospital_id, eta) for h, eta in zip(batch, minutes))
    return result


@lru_cache(maxsize=128)
def _directions(points, token, minute):
    coordinates = ";".join(f"{lon:.6f},{lat:.6f}" for lon, lat in points)
    params = urlencode({"geometries": "geojson", "overview": "full", "access_token": token})
    url = f"https://api.mapbox.com/directions/v5/mapbox/driving-traffic/{coordinates}?{params}"
    try:
        with urlopen(url, timeout=3) as response:
            data = json.load(response)
        if data.get("code") != "Ok":
            return None
        route = data["routes"][0]
        if route["geometry"]["type"] != "LineString":
            return None
        if any(not math.isfinite(route[key]) or route[key] < 0 for key in ("duration", "distance")):
            return None
        return {
            "geometry": route["geometry"], "distance": route["distance"],
            "eta_minutes": round(route["duration"] / 60, 2),
        }
    except (OSError, HTTPException, ValueError, KeyError, TypeError, IndexError):
        return None


def traffic_durations(points):
    token = get_settings().MAPBOX_ACCESS_TOKEN
    return _durations(points, token, int(time.monotonic() // 60)) if token else ()


def route_directions(start, end):
    token = get_settings().MAPBOX_ACCESS_TOKEN
    return _directions((start, end), token, int(time.monotonic() // 60)) if token else None


def hospital_directions(latitude, longitude, hospital):
    return route_directions((longitude, latitude), (hospital.longitude, hospital.latitude))
