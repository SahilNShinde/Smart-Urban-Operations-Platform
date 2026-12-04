# Hospital Management Module — FastAPI + PostgreSQL/PostGIS Backend

## Features Implemented
- **Hospital Registration & PostGIS Storage** (`/api/hospitals/register`): Stores coordinates as `GEOGRAPHY(Point, 4326)` with a GIST spatial index.
- **Real-Time Bed Availability & WebSockets** (`/api/hospitals/{id}/beds`, `/ws/hospitals`): Automatically recalculates `available_beds`, `available_icu_beds`, `available_emergency_beds`, and `readiness_status`, broadcasting updates over WebSockets.
- **Emergency Room Reservation** (`/api/emergencies`, `/api/reservations`): Enforces operator confirmation before marking a bed confirmed, prevents double-booking via row-level locks (`SELECT ... FOR UPDATE`) + unique partial index, notifies the ambulance dashboard on confirmation, and auto-releases expired or cancelled reservations.
- **PostGIS Hospital Ranking** (`/api/hospitals/rank`, `/api/emergencies/{id}/nearest`): Computes `ST_Distance` / `ST_DWithin`, ETA, suitability score breakdown, and excludes inactive or facility-mismatched hospitals.

## Running with PostgreSQL + PostGIS (Docker)
```bash
cd backend
docker compose up --build
```
- FastAPI API: `http://localhost:8000`
- Swagger Docs: `http://localhost:8000/docs`
- WebSocket Feed: `ws://localhost:8000/ws/hospitals`

## Running Locally (Auto-Fallback to DEMO MODE if PostgreSQL is offline)
```bash
cd backend
pip install -r requirements.txt
uvicorn app.main:app --reload --port 8000
```
If PostgreSQL is unreachable, the service automatically starts in **DEMO MODE** using local simulated data so the dashboard remains fully functional.
