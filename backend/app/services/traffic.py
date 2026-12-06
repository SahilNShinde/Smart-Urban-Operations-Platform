"""Historical zone-to-zone estimates from the standalone Mumbai traffic model."""
import json
from datetime import timedelta, timezone
from functools import lru_cache
from pathlib import Path
from runpy import run_path

from shapely.geometry import Point, shape

DATA = Path(__file__).resolve().parents[3] / "ambulance" / "borivali-bandra-backend"
IST = timezone(timedelta(hours=5, minutes=30))


@lru_cache(maxsize=1)
def traffic_data():
    features = json.loads((DATA / "traffic-zones.geojson").read_text(encoding="utf-8"))["features"]
    hospital_data = json.loads((DATA / "hospital-zone-traffic.json").read_text(encoding="utf-8"))
    features.extend(hospital_data["features"])
    zones = [(f["properties"]["MOVEMENT_ID"], shape(f["geometry"])) for f in features]
    loader = run_path(str(DATA / "traffic_lookup.py"))["load_traffic_tables"]
    _, _, pairs, _, _, hours = loader(
        DATA / "borivali-bandra-eta-model.json", DATA / "borivali-bandra-travel-times.csv"
    )
    return zones, pairs, hours, hospital_data["eta_seconds"]


def zone_at(latitude, longitude):
    zones, _, _, _ = traffic_data()
    point = Point(longitude, latitude)
    return next((zone for zone, polygon in zones if polygon.covers(point)), None)


def historical_eta(origin, destination, day, hour):
    _, pairs, hours, hospital_seconds = traffic_data()
    key = f"{origin}|{destination}|{day}|{hour}"
    seconds = hospital_seconds.get(key)
    pair = pairs.get((origin, destination))
    if seconds is None and pair and key in hours:
        seconds = pair["eta_seconds"].get(key)
    return round(seconds / 60, 2) if seconds and seconds > 0 else None


def travel_estimate(origin, destination, when, distance_km, speed_kmh):
    local = when.astimezone(IST)
    day = "weekends" if local.weekday() >= 5 else "weekdays"
    eta = historical_eta(origin, destination, day, local.hour)
    if eta is not None:
        return eta, "2019 historical car traffic"
    return round(distance_km * 1.28 / speed_kmh * 60 + 2.5, 1), "Distance-based estimate"
