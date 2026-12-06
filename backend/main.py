
import sys
from pathlib import Path
from datetime import datetime

import requests
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware

sys.path.append(str(Path(__file__).resolve().parent))
from traffic_module import get_traffic_data, get_route_data


app = FastAPI(
    title="Smart Urban Operations API",
    version="2.0.0"
)


app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:3000",
        "http://127.0.0.1:3000"
    ],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"]
)


ETA_API = "http://127.0.0.1:8000/eta"


@app.get("/")
def home():
    return {
        "status": "running",
        "service": "Traffic-Aware ETA API"
    }


# --------------------------------------------------
# INTEGRATED HISTORICAL ML + LIVE TRAFFIC ETA
# --------------------------------------------------

@app.get("/api/eta")
def integrated_eta(
    origin_lon: float,
    origin_lat: float,
    destination_lon: float,
    destination_lat: float,
    origin_zone: int,
    destination_zone: int,
    day: str = None,
    hour: int = None
):
    try:
        now = datetime.now()

        if day is None:
            day = "weekends" if now.weekday() >= 5 else "weekdays"

        if hour is None:
            hour = now.hour

        # 1. Get live traffic from Mapbox
        origin = f"{origin_lon},{origin_lat}"
        destination = f"{destination_lon},{destination_lat}"

        traffic = get_traffic_data(origin, destination)

        # 2. Get historical ETA from friend's model
        response = requests.get(
            ETA_API,
            params={
                "origin": origin_zone,
                "destination": destination_zone,
                "day": day,
                "hour": hour
            },
            timeout=30
        )

        response.raise_for_status()
        historical = response.json()

        historical_eta = historical["eta_minutes"]
        live_eta = traffic["traffic_duration_min"]
        typical_eta = traffic["typical_duration_min"]

        # 3. Calculate traffic adjustment factor
        traffic_factor = live_eta / typical_eta

        # 4. Adjust historical ETA using current traffic
        adjusted_eta = historical_eta * traffic_factor

        return {
            "origin_zone": origin_zone,
            "destination_zone": destination_zone,
            "day": day,
            "hour": hour,

            "distance_km": traffic["distance_km"],

            "mapbox_live_eta_min": round(live_eta, 2),
            "mapbox_typical_eta_min": round(typical_eta, 2),
            "traffic_delay_percent": traffic["delay_percentage"],
            "traffic_level": traffic["traffic_level"],

            "historical_ml_eta_min": round(historical_eta, 2),
            "traffic_adjustment_factor": round(traffic_factor, 4),
            "traffic_adjusted_eta_min": round(adjusted_eta, 2),

            "estimation_method": (
                "Historical ML ETA adjusted by live Mapbox traffic ratio"
            ),

            "note": (
                "Traffic-adjusted estimate, not a separately trained "
                "traffic-aware ML prediction. Historical model uses "
                "2019 passenger-car data, not ambulance-specific data."
            )
        }

    except requests.RequestException as e:
        raise HTTPException(
            status_code=502,
            detail=f"ETA model API error: {str(e)}"
        )

    except Exception as e:
        raise HTTPException(
            status_code=500,
            detail=f"ETA integration error: {str(e)}"
        )


# --------------------------------------------------
# MAPBOX FASTEST ROUTE + ROUTE GEOMETRY + DIRECTIONS
# --------------------------------------------------

@app.get("/api/routes")
def get_routes(
    origin_lon: float,
    origin_lat: float,
    destination_lon: float,
    destination_lat: float
):
    try:
        origin = f"{origin_lon},{origin_lat}"
        destination = f"{destination_lon},{destination_lat}"

        route_data = get_route_data(origin, destination)

        return route_data

    except requests.RequestException as e:
        raise HTTPException(
            status_code=502,
            detail=f"Mapbox route API error: {str(e)}"
        )

    except Exception as e:
        raise HTTPException(
            status_code=500,
            detail=f"Route calculation error: {str(e)}"
        )

# RainSafe service integration (separate process)
import os
from fastapi import Body
from fastapi.responses import JSONResponse
from urllib.parse import quote

RAINSAFE_API = os.getenv('RAINSAFE_API_URL', 'http://127.0.0.1:8002').rstrip('/')

def rainsafe_request(method, path, body=None):
    try:
        response = requests.request(method, RAINSAFE_API + path,
                                    json=body, timeout=(5, 45))
        return JSONResponse(status_code=response.status_code, content=response.json())
    except requests.Timeout:
        raise HTTPException(504, 'RainSafe service timed out')
    except (requests.RequestException, ValueError):
        raise HTTPException(502, 'RainSafe service unavailable or invalid response')

@app.get('/api/rainsafe/health')
def rainsafe_health(): return rainsafe_request('GET', '/health')

@app.get('/api/rainsafe/zones')
def rainsafe_zones(): return rainsafe_request('GET', '/zones')

@app.get('/api/rainsafe/live')
def rainsafe_live(): return rainsafe_request('GET', '/live')

@app.get('/api/rainsafe/historical/events')
def rainsafe_events(): return rainsafe_request('GET', '/historical/events')

@app.get('/api/rainsafe/historical/{event_id}')
def rainsafe_history(event_id: str):
    return rainsafe_request('GET', '/historical/' + quote(event_id, safe=''))

@app.get('/api/rainsafe/simulator/config')
def rainsafe_config(): return rainsafe_request('GET', '/simulator/config')

@app.post('/api/rainsafe/simulate')
def rainsafe_simulate(body: dict = Body(...)):
    return rainsafe_request('POST', '/simulate', body)

@app.post('/api/rainsafe/predict')
def rainsafe_predict(body: dict = Body(...)):
    return rainsafe_request('POST', '/predict', body)
