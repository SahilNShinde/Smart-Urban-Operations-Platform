# Mumbai RainSafe API Integration Guide

Base URL: http://127.0.0.1:8000

## API Endpoints

| Method | Endpoint | Purpose |
|---|---|---|
| GET | / | API information |
| GET | /health | Service health |
| GET | /zones | Zone information |
| POST | /predict | Custom risk calculation |
| GET | /live | Live weather dashboard |
| GET | /historical/events | Historical event catalogue |
| GET | /historical | Complete historical replay |
| GET | /historical/{event_id} | Selected historical event |
| GET | /simulator/config | Simulator settings |
| POST | /simulate | Rainfall simulation |

## POST /predict

Example request:

    {
        "zone_name": "Andheri",
        "rainfall_1hr_mm": 15,
        "rainfall_3hr_mm": 45,
        "rainfall_6hr_mm": 90,
        "rainfall_24hr_mm": 90,
        "rainfall_48hr_mm": 90
    }

Static geographical and drainage features are loaded automatically.
Rainfall accumulations must be non-negative and non-decreasing.

## POST /simulate

Example request:

    {
        "zone_name": "All",
        "intensity": 15,
        "duration": 6,
        "previous_rainfall": 0
    }

Accepted inputs:

- Zone: All or any supported zone name.
- Intensity: 0-100 mm/hr.
- Duration: 1, 3, 6, 12 or 24 hours.
- Previous rainfall: 0-2400 mm.

## Supported Zones

| Zone ID | Zone Name |
|---|---|
| 0 | Bandra |
| 1 | Santacruz |
| 2 | Vile Parle |
| 3 | Andheri |
| 4 | Jogeshwari |
| 5 | Goregaon |
| 6 | Malad |
| 7 | Kandivali |
| 8 | Borivali |

## Important Response Fields

- zone_id: Dataset zone identifier.
- zone_name: Zone name.
- WRS: Primary waterlogging risk score.
- ml_wrs: Experimental XGBoost risk score.
- RSI: Rainfall Severity Index.
- GSI: Geographical Susceptibility Index.
- DSI: Drainage Susceptibility Index.
- WDSF: Watershed Drainage Susceptibility Factor.
- CSI: Combined Susceptibility Index.
- risk_level: Green, Yellow, Orange or Red.
- risk_label: Public-facing risk label.
- risk_color: Dashboard colour.
- risk_explanation: Risk explanation.
- advisory: Suggested precaution.
- out_of_training_range: ML extrapolation warning.

## Risk Thresholds

| Category | WRS Range | Public Label |
|---|---|---|
| Green | 0 to below 0.25 | Low |
| Yellow | 0.25 to below 0.45 | Moderate |
| Orange | 0.45 to below 0.75 | High |
| Red | 0.75 to 1.00 | Very High |

## Live Weather

GET /live returns:

- Current weather timestamp.
- Nine zone risk records.
- Recent hourly trends.
- Risk category counts.
- Cached response indicator.
- Stale data indicator.

Refresh every five minutes.

If stale is true, display the warning and original timestamp.
Use grey for unavailable current risk information.

## Historical Replay

Available events:

- august_2020: 24 hourly frames.
- august_2025: 48 hourly frames.

Use the snapshots and timeline data for playback.
Historical timestamp timezone is unconfirmed.

## Frontend Integration

React -> Node.js/Express -> FastAPI

Suggested ports:

- React: 5173
- Node.js: 5000
- FastAPI: 8000

Use zone_name to match static map overlays.
Dataset zone IDs differ from the prototype map numbering.

Use WRS as the primary displayed risk score.
Keep live, historical and simulation modes separate.
Display training-range warnings when applicable.

## Error Codes

- 200: Successful response.
- 404: Unknown resource.
- 422: Invalid request.

## Interactive Documentation

Swagger UI:
http://127.0.0.1:8000/docs

OpenAPI schema:
http://127.0.0.1:8000/openapi.json

## Disclaimer

Experimental academic prototype.
XGBoost approximates formula-generated risk scores.
Real-world predictive accuracy is not established.
Simulation results are hypothetical, not forecasts.
This system does not replace official weather warnings.