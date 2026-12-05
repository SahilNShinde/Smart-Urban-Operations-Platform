"""Live and historical traffic for supported Mumbai Movement zone pairs."""
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from functools import lru_cache
from typing import Literal

from fastapi import APIRouter, HTTPException, Query

from app.services.mapbox import route_directions, traffic_durations
from app.services.traffic import historical_eta, traffic_data

router = APIRouter(prefix="/api/traffic", tags=["Traffic"])

DISPLAY_NAMES = {
    "104": "Link Road, Borivali West",
    "584": "Station Road, Bandra East",
    "578": "Kher Wadi Road, Bandra East",
    "471": "Carter Road, Bandra West",
    "634": "Bandra Kurla Complex Road, Bandra East",
}


@lru_cache(maxsize=1)
def zone_catalog():
    zones, pairs, _, _ = traffic_data()
    points = {zone: polygon.representative_point() for zone, polygon in zones}
    catalog = {}
    for origin, destination in pairs:
        model = pairs[origin, destination]
        for zone, labels in ((origin, model["origin_zones"]), (destination, model["destination_zones"])):
            point = points[zone]
            catalog[zone] = {"id": zone, "name": DISPLAY_NAMES.get(zone, labels[zone]),
                             "latitude": point.y, "longitude": point.x}
    return list(catalog.values())


@router.get("/zones")
def get_traffic_zones():
    _, pairs, _, _ = traffic_data()
    return {"zones": zone_catalog(), "connections": {
        zone["id"]: [destination for origin, destination in pairs if origin == zone["id"]]
        for zone in zone_catalog()
    }}


@router.get("/analytics")
def get_traffic_analytics(
    origin: str,
    destination: str,
    day: Literal["weekdays", "weekends"] = "weekdays",
    hour: int = Query(default=9, ge=0, le=23),
):
    _, pairs, _, _ = traffic_data()
    if (origin, destination) not in pairs:
        raise HTTPException(404, "This directional zone pair is outside the traffic model.")
    return {
        "comparisons": [
            {"id": end, "eta_minutes": historical_eta(origin, end, day, hour)}
            for start, end in pairs if start == origin
        ],
        "hourly": [historical_eta(origin, destination, day, slot) for slot in range(24)],
    }

# Keep upstream requests bounded across users.
_workers = ThreadPoolExecutor(max_workers=4, thread_name_prefix="traffic-mapbox")


@router.get("/live")
def get_live_traffic(origin: str, destination: str):
    _, pairs, _, _ = traffic_data()
    if (origin, destination) not in pairs:
        raise HTTPException(404, "This directional zone pair is outside the traffic model.")
    catalog = {zone["id"]: (zone["longitude"], zone["latitude"]) for zone in zone_catalog()}
    destinations = [end for start, end in pairs if start == origin]
    start = catalog[origin]
    # Matrix traffic supports nine destinations plus the source.
    route_request = _workers.submit(route_directions, start, catalog[destination])
    durations = {}
    matrix_available = False
    for index in range(0, len(destinations), 9):
        batch = destinations[index:index + 9]
        minutes = traffic_durations((start, *(catalog[end] for end in batch)))
        if len(minutes) == len(batch):
            matrix_available = True
            durations.update(zip(batch, minutes))
    route = route_request.result()
    if not matrix_available and route is None:
        raise HTTPException(503, "Live Mapbox traffic is unavailable.")
    if route:
        durations[destination] = route["eta_minutes"]
    return {
        "source": "Mapbox driving traffic",
        "checked_at": datetime.now(timezone.utc),
        "comparisons": [
            {"id": end, "eta_minutes": durations.get(end),
             "status": ("estimated" if durations[end] is not None else "no_route") if end in durations else "unavailable"}
            for end in destinations
        ],
        "route": route,
    }
