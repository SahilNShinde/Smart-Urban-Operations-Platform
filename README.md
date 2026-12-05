# Smart Urban Operations Platform

An intelligent real-time decision-support platform for emergency dispatchers, hospital operators, and city planners across the **Bandra – Borivali (Mumbai)** corridor.

It combines a Next.js + Mapbox/Leaflet frontend with a FastAPI + PostgreSQL/PostGIS + WebSocket backend for live traffic routing, hospital bed management, ambulance dispatch with live GPS tracking, and real-time monsoon waterlogging simulation.

---

## Live Modules & What Was Built

### 1. Traffic Analytics (`/traffic`)
* **Live Mapbox Driving Traffic (`GET /api/traffic/live`):** Fetches current travel times across supported Mumbai Movement zone pairs via Mapbox Directions & Matrix APIs, renders the road route polyline on the Mumbai map, and auto-refreshes every 60 seconds while open.
* **Historical Mode (`GET /api/traffic/analytics`):** Compares 2019 Q2–Q4 Mumbai Movement passenger-car travel times by weekday/weekend and 24-hour IST departure slots (`GET /api/traffic/zones`).

### 2. Hospital Command (`/hospitals`)
* **Real-Time Bed & Capacity Registry:** Register hospitals (`POST /api/hospitals/register`), update general/ER/ICU bed counts (`PATCH /api/hospitals/{hospital_id}/beds`), and automatically recalculate readiness (`Ready`, `Limited`, `Critical`, `Offline`).
* **Reservation Safety & Operator Queue:** Enforces operator confirmation (`POST /api/reservations/{id}/accept`, `reject`, `cancel`, `checkin`) with database locks (`SELECT ... FOR UPDATE` + unique partial index on PostgreSQL) and automatic expiration release.
* **WebSocket Live Feed (`/ws/hospitals`):** Broadcasts snapshots on hospital registration, bed updates, emergency requests, reservation decisions, ambulance GPS updates, and expirations.
* **Live & Demo Modes:** Supports empty-database real operational mode when connected to PostgreSQL with `DEMO_MODE=false`, or automatic SQLite demo fallback when PostgreSQL is offline.

### 3. Ambulance Care & Dispatch (`/emergency-routes`)
* **Incident Creation & Hospital Ranking:** Create emergency incidents (`POST /api/emergencies`) manually or via device GPS (**Use current GPS**), and rank eligible hospitals (`GET /api/emergencies/{request_id}/nearest`, `POST /api/ambulance/recommend-hospital`) using PostGIS/Haversine distance, live Mapbox driving-traffic ETAs, bed capacity, specialization, and data freshness.
* **Route Preview & Bed Holds (`AmbulanceRouteMap`):** Displays live Mapbox/OSM driving routes (`GET /api/ambulance/route/{hospital_id}`) from pickup (or live ambulance GPS once confirmed) to the selected hospital, synchronized via `/ws/hospitals`.
* **Opt-In Live GPS Tracking (`AmbulanceLocationSharing`):** Shares browser geolocation (`PATCH /api/ambulances/{ambulance_id}/location`) to recompute remaining Mapbox Directions ETA, extend confirmed bed hold deadlines, and sync both ambulance and hospital dashboards over WebSocket.

### 4. What-If Rainfall Simulator (`/simulation` — *What if it rains?*)
* **Scenario Builder:** Simulates waterlogging risk across 9 Western Mumbai study areas (*Borivali, Kandivali, Malad, Goregaon, Jogeshwari, Andheri, Vile Parle, Santacruz, Bandra*) with rain intensity presets, custom rainfall totals (`mm`), durations (`1 h`–`24 h`), previous 24-hour ground saturation, and **Sync live Mumbai rainfall** (`GET /api/simulation/live-weather` via Open-Meteo).
* **Live Mapbox GL JS Risk Map (`SimulatedRiskMap`):** Renders interactive GeoJSON study-area polygons color-coded by risk tier (`Low`, `Moderate`, `High`, `Very high`) on `mapbox://styles/mapbox/light-v11` (with OpenStreetMap fallback), includes a toggleable **Live Mapbox traffic** vector overlay (`mapbox://mapbox.mapbox-traffic-v1`), and supports clicking any zone on the map.
* **Real-Time Backend & WebSocket (`/api/simulation/*`, `/ws/simulation`):** Computes hydrological risk index, pooling depth (`cm`), drainage load (`%`), and live Mapbox Borivali–Bandra corridor slowdown (`POST /api/simulation/run`, `POST /api/simulation/reset`), broadcasting updates over `/ws/simulation` to all connected clients.

---

## Summary of Key Changes

* **Backend (`backend/`)**
  * Added live Mapbox Matrix & Directions helpers in [`backend/app/services/mapbox.py`](backend/app/services/mapbox.py) and historical traffic lookup in [`backend/app/services/traffic.py`](backend/app/services/traffic.py).
  * Added [`backend/app/routers/traffic.py`](backend/app/routers/traffic.py) (`/api/traffic/zones`, `/api/traffic/analytics`, `/api/traffic/live`).
  * Added [`backend/app/services/flood_simulation.py`](backend/app/services/flood_simulation.py) and [`backend/app/routers/simulation.py`](backend/app/routers/simulation.py) (`/api/simulation/state`, `/api/simulation/run`, `/api/simulation/reset`, `/api/simulation/live-weather`).
  * Updated [`backend/app/routers/ws.py`](backend/app/routers/ws.py) and [`backend/app/services/websocket_manager.py`](backend/app/services/websocket_manager.py) to serve both `/ws/hospitals` and `/ws/simulation` with origin checks.
  * Updated [`backend/app/main.py`](backend/app/main.py), [`backend/app/config.py`](backend/app/config.py), [`backend/app/routers/emergencies.py`](backend/app/routers/emergencies.py), [`backend/app/services/ranking.py`](backend/app/services/ranking.py), [`backend/app/services/reservation_service.py`](backend/app/services/reservation_service.py), and [`backend/app/services/demo_simulator.py`](backend/app/services/demo_simulator.py) for Mapbox traffic ranking, GPS-driven hold extensions, opt-in `SIMULATE_AMBULANCE_MOVEMENT`, and gating initial demo seeding behind `demo_mode`.
  * Expanded backend test suite in [`backend/tests/test_hospital_module.py`](backend/tests/test_hospital_module.py) (`12 passed`).
* **Frontend (`src/`)**
  * Upgraded [`src/app/traffic/page.tsx`](src/app/traffic/page.tsx) to default to Live Mapbox traffic with 60s refresh, road route SVG polyline, and Historical · 2019 mode.
  * Upgraded [`src/app/emergency-routes/page.tsx`](src/app/emergency-routes/page.tsx), [`src/app/emergency-routes/AmbulanceRouteMap.tsx`](src/app/emergency-routes/AmbulanceRouteMap.tsx), [`src/app/emergency-routes/AmbulanceLocationSharing.tsx`](src/app/emergency-routes/AmbulanceLocationSharing.tsx), and [`src/lib/hospitalApi.ts`](src/lib/hospitalApi.ts) for real-user GPS pickup, live route preview, live WebSocket synchronization, and opt-in GPS sharing.
  * Updated [`src/components/hospitals/HospitalDashboard.tsx`](src/components/hospitals/HospitalDashboard.tsx) and [`src/components/hospitals/HospitalMap.tsx`](src/components/hospitals/HospitalMap.tsx) with Mapbox basemap support, live update timestamps, and empty-DB operational states.
  * Implemented the **What If It Rains?** simulator in [`src/app/simulation/page.tsx`](src/app/simulation/page.tsx), [`src/app/simulation/SimulatedRiskMap.tsx`](src/app/simulation/SimulatedRiskMap.tsx), [`src/app/simulation/simulation.module.css`](src/app/simulation/simulation.module.css), and [`src/lib/simulationApi.ts`](src/lib/simulationApi.ts).

---

## Tech Stack

* **Frontend:** Next.js 16, React 19, TypeScript, CSS Modules, Mapbox GL JS (`mapbox-gl`), Leaflet
* **Backend:** FastAPI, SQLAlchemy, PostgreSQL + PostGIS (with SQLite demo fallback), Shapely, WebSockets
* **External Live APIs:** Mapbox Directions & Matrix APIs, Mapbox Streets/Light & Traffic vector tiles, Open-Meteo Live Weather API

---

## Getting Started

### 1. Environment Configuration

* **Frontend (`.env.local` in repo root):**
  ```env
  NEXT_PUBLIC_MAPBOX_TOKEN=your_mapbox_public_token
  # Optional overrides (defaults to http://127.0.0.1:8000):
  # NEXT_PUBLIC_HOSPITAL_API_URL=http://127.0.0.1:8000
  # NEXT_PUBLIC_HOSPITAL_WS_URL=ws://127.0.0.1:8000
  ```

* **Backend (`backend/.env` copied from `backend/.env.example`):**
  ```env
  DATABASE_URL=postgresql+psycopg2://suop_user:suop_password@localhost:5432/suop_hospitals
  DEMO_MODE=false
  SIMULATE_AMBULANCE_MOVEMENT=false
  MAPBOX_ACCESS_TOKEN=your_mapbox_token
  CORS_ORIGINS=http://localhost:3000,http://127.0.0.1:3000
  ```

### 2. Running the Full Project

#### Option A: PostgreSQL + PostGIS with Docker (`DEMO_MODE=false`)
```bash
cd backend
DEMO_MODE=false docker compose up --build
```
Then in another terminal:
```bash
npm install
npm run dev
```

#### Option B: Local Python + Next.js (Auto SQLite Demo Fallback if PostgreSQL is offline)
**Terminal 1 — Backend:**
```bash
cd backend
pip install -r requirements.txt
uvicorn app.main:app --reload --host 127.0.0.1 --port 8000
```
**Terminal 2 — Frontend:**
```bash
npm install
npm run dev
```

### 3. Open the Live UIs
* **Traffic Analytics:** [http://localhost:3000/traffic](http://localhost:3000/traffic)
* **Hospital Command:** [http://localhost:3000/hospitals](http://localhost:3000/hospitals)
* **Ambulance Care & Dispatch:** [http://localhost:3000/emergency-routes](http://localhost:3000/emergency-routes)
* **What-If Rainfall Simulator:** [http://localhost:3000/simulation](http://localhost:3000/simulation)
* **FastAPI Swagger Docs:** [http://127.0.0.1:8000/docs](http://127.0.0.1:8000/docs)

---

## Verification

* **Backend tests:**
  ```bash
  cd backend
  pytest -q --disable-warnings
  ```
* **Frontend production build:**
  ```bash
  npm run build
  ```

---

## License

The project code uses the MIT License. The ETA backend's [data and data-derived artifacts](ambulance/borivali-bandra-backend/README.md#data-and-license) use CC BY-NC 4.0.
