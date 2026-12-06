# Mumbai RainSafe API

Hyperlocal Rainfall and Waterlogging Risk Zoning System
for Mumbai Using Machine Learning and Geospatial Analysis.

## Features

- Nine Mumbai zones
- WRS V2B risk calculation
- XGBoost Tuned model inference
- Live Open-Meteo weather integration
- Historical rainfall replay
- What-if rainfall simulator
- Five-minute weather caching
- Timestamped offline fallback

## Installation

Open a terminal inside the extracted Mumbai_RainSafe_API folder.

Recommended: Python 3.13 in a clean virtual environment.

Create a virtual environment:

    python -m venv .venv

Activate on Windows:

    .venv\Scripts\activate

Install dependencies:

    python -m pip install -r requirements.txt

Start FastAPI:

    python -m uvicorn app:app --host 127.0.0.1 --port 8000

## Access

API: http://127.0.0.1:8000

Swagger documentation: http://127.0.0.1:8000/docs

Health check: http://127.0.0.1:8000/health

## Integration

React frontend -> Node.js/Express -> FastAPI

Suggested ports:

- React: 5173
- Node.js: 5000
- FastAPI: 8000

Keep app.py, models, config and data in the same folder.

No model retraining, Google Drive or Google Colab is required.

## Limitations

- Experimental academic prototype.
- WRS V2B is the primary risk score.
- XGBoost approximates formula-generated risk scores.
- Independent real-world predictive accuracy is not established.
- Historical timestamp timezone is unconfirmed.
- Live and training rainfall definitions are not fully verified.
- Open-Meteo provides gridded weather estimates.
- Drainage features represent mapped infrastructure,
  not measured drainage capacity.
- Zone boundaries are illustrative, not official BMC wards.
- Simulator results are hypothetical, not forecasts.
- Stale fallback data must not be displayed as current risk.
- This system does not replace official weather warnings.