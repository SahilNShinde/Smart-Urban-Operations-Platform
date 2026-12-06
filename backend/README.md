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

## Ambulance decision support

Open `/emergency-routes` to create an incident or resume an existing one. Select a hospital to request a bed. The hospital operator accepts or rejects it on `/hospitals`. Both pages receive reservation changes over the existing WebSocket. The confirmed ambulance inherits the reservation ETA. External telemetry can update an en-route ambulance with `PATCH /api/ambulances/{ambulance_id}/location` using its active `request_id`, latitude, longitude and optional ETA in minutes. Use demo simulation only for simulated trips.

The incident preview endpoint `POST /api/ambulance/recommend-hospital` takes latitude, longitude, required_specialization and requires_icu. It and the existing rank and nearest endpoints share one scoring implementation. Eligibility requires active intake, required capabilities, available general and ER beds, ICU capacity when requested, and a hospital record updated within `AVAILABILITY_MAX_AGE_MINUTES` (prototype default 60). Freshness uses the existing hospital update timestamp, including simulated and reservation updates. Final score out of 100 is `60 × exp(-ETA_minutes / 25) + 40 × (1 - occupied_beds / total_beds)`. A tie goes to lower ETA, then hospital ID. All weights and thresholds are prototype settings.

The demo uses the three hospitals from `sql/seed_3_hospitals.sql` with their original coordinates and starting bed counts. Point-in-polygon lookup places Lilavati in zone 48, Kokilaben in zone 313 and Apex in zone 137. Trips from the 13 original traffic zones to these three destination zones use the median of available 2019 Q2–Q4 quarterly mean travel times for the same direction, IST hour and day type. Missing observations use the labeled distance-based approximation. These are historical passenger-car estimates.

Run the incident replay from the backend directory with `python -m pytest -q -s -k covered_zone_demo_incident`. It starts in Borivali zone 104 at Monday 09:00 IST, ranks all three hospitals, then fills the remaining ER beds at Apex and repeats the ranking for the same incident. To regenerate the additional traffic lookup, run `build_hospital_traffic.py` in the ambulance model folder with the extracted Uber dataset directory as its argument.

Confirmed beds are held from operator acceptance through the reservation ETA plus a handover allowance (`CONFIRMED_HOLD_TTL_SECONDS`, default 1200 seconds). GPS updates query Mapbox Directions from the new coordinates to the confirmed hospital. A later projected arrival extends the active hold in the same transaction. A client-provided ETA can serve as a fallback if Mapbox is unavailable. If neither source provides a new ETA, the backend records the coordinates and retains the existing ETA and hold. Earlier arrivals can check in immediately. Pending requests retain their separate confirmation timeout.

Mapbox configuration uses `NEXT_PUBLIC_MAPBOX_TOKEN` in the frontend `.env.local` for hospital map tiles and `MAPBOX_ACCESS_TOKEN` in `backend/.env` for traffic-aware ranking. When enabled, ranking sends incident and eligible hospital coordinates to the Mapbox driving-traffic Matrix API. Results are reused within the same minute. Unreachable routes are excluded. On service errors, the ranking uses the existing historical or distance estimate and reports its source.

## Live traffic and GPS

`/traffic` opens in Live Mapbox mode and refreshes from `GET /api/traffic/live` once per minute while visible. Use Historical to compare the archived IST departure slots. Both ETA modes identify their data source.

On a confirmed ambulance trip, **Share live GPS** asks the browser for location permission. Use HTTPS or localhost and open the trip on the ambulance device. The browser sends coordinates to the existing GPS endpoint and both dashboards receive confirmed ETA and hold updates over WebSocket. Simulated ambulance movement is opt-in via `SIMULATE_AMBULANCE_MOVEMENT=true`. Use PostgreSQL and `DEMO_MODE=false` when working with operational data.

## Production access and Gemini

The supplied Compose file is for a loopback-only local demo. For deployment use
one API worker (event broadcasts and simulator state are process-local), a private
PostGIS database and a single HTTPS origin for Next.js, /api/ and /ws/.
Configure APP_ENV=production, DEMO_MODE=false, SIMULATE_AMBULANCE_MOVEMENT=false,
DATABASE_URL with a distinct database credential and verified TLS, CORS_ORIGINS
with the exact HTTPS origin, and a random OPERATIONS_GATEWAY_SECRET of at least
32 characters. Keep development .env files out of the release.

The authentication gateway must require a staff login for every route, including
WebSocket upgrades, replace incoming X-Operations-Gateway and X-Operations-Role
headers, and inject the server secret and the verified user's role. Restrict direct
network access to the API. Viewers can read the shared operations workspace and
rank destinations. Operators can change operational records and request Gemini
summaries. Admins can also register hospitals and release expired holds. These
roles cover one shared dispatch organization. Hospital-level tenant isolation
requires separate authorization. Use Secure, HttpOnly session cookies, enforce
request size and rate limits at ingress, and log the authenticated actor and
mutation outcome without request bodies or credentials.

Inject GEMINI_API_KEY into the backend from the deployment secret store.
GEMINI_MODEL selects a generateContent-capable Gemini model enabled for that key.
AI Assist sends aggregate operational counts only, on explicit request. Set provider
quotas and spending limits for the production project. A failed AI call leaves
the dispatch workflow available.

An HTTPS Basic-auth gateway example is provided in operations.nginx.conf.example.
Use individual bcrypt htpasswd entries, map staff usernames to operator or admin
in roles.map (one nginx map entry per line), and provision the secret include
outside the repo. Unmapped authenticated staff receive viewer access. Adapt the
hostname, certificate paths and rate limits to the deployment. An existing SSO
gateway can enforce the same header contract instead.
