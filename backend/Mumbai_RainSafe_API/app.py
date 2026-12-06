
from pathlib import Path
import json
import pandas as pd
import numpy as np
import requests
import xgboost as xgb

from fastapi import FastAPI, HTTPException
from pydantic import BaseModel, Field
from typing import Literal

API_PATH = Path(__file__).resolve().parent

app = FastAPI(
    title="Mumbai RainSafe API",
    description="Experimental rainfall and waterlogging risk assessment",
    version="1.0.0"
)

def load_json(relative_path):
    with open(API_PATH / relative_path) as f:
        return json.load(f)


selected_features = load_json("config/final_selected_features.json")
formula_norm = load_json("config/formula_normalization.json")
wrs_config = load_json("config/wrs_v2_config.json")
threshold_config = load_json("config/final_risk_threshold_config.json")
simulator_config = load_json("config/simulator_config.json")

zones = pd.DataFrame(load_json("data/simulator_zone_features.json"))

thresholds = threshold_config["selected_thresholds"]
risk_order = threshold_config["risk_order"]
training_ranges = simulator_config["training_ranges"]

historical_data = load_json("data/historical_replay_dashboard.json")

model = xgb.XGBRegressor()
model.load_model(str(API_PATH / "models/xgb_tuned.json"))
def normalize_feature(X, feature):
    limits = formula_norm[feature]
    return (
        (X[feature] - limits["min"]) /
        (limits["max"] - limits["min"])
    ).clip(0, 1)


def calculate_wrs(X):

    # Rainfall Severity Index
    rsi = sum(
        weight * (X[f"rainfall_{h}hr_mm"] / limit).clip(0, 1)
        for h, limit, weight in [
            (1, 50, 0.30),
            (3, 100, 0.25),
            (6, 150, 0.15),
            (24, 200, 0.20),
            (48, 300, 0.10)
        ]
    ).clip(0, 1)

    # Geographical Susceptibility Index
    gsi = (
        0.60 * (1 - X["elevation_m"] / 30).clip(0, 1)
        + 0.15 * (1 - X["distance_to_coast_m"] / 5000).clip(0, 1)
        + 0.25 * (1 - X["distance_to_nearest_waterway_m"] / 1000).clip(0, 1)
    )

    # Drainage Susceptibility Index
    dsi = (
        0.50 * (1 - normalize_feature(X, "drainage_density_km_per_km2"))
        + 0.50 * normalize_feature(X, "distance_to_nearest_drain_m")
    )

    # Watershed Drainage Susceptibility Factor
    wdsf = 1 - normalize_feature(X, "watershed_drainage_density")

    # Combined Susceptibility Index
    weights = wrs_config["effective_weights"]

    csi = (
        weights["GSI"] * gsi
        + weights["local_DSI"] * dsi
        + weights["watershed_factor"] * wdsf
    )

    # Final Waterlogging Risk Score
    wrs = (
        rsi + wrs_config["alpha"] * csi * rsi * (1 - rsi)
    ).clip(0, 1)

    return pd.DataFrame({
        "RSI": rsi,
        "GSI": gsi,
        "DSI": dsi,
        "WDSF": wdsf,
        "CSI": csi,
        "WRS": wrs
    })


def classify_risk(scores):
    return pd.cut(
        scores,
        bins=[0, thresholds["Yellow"], thresholds["Orange"],
              thresholds["Red"], np.inf],
        labels=risk_order,
        right=False
    )


def predict_ml(X):
    raw_predictions = model.predict(X[selected_features])

    return pd.DataFrame({
        "ml_wrs_raw": raw_predictions,
        "ml_wrs": np.clip(raw_predictions, 0, 1)
    }, index=X.index)


def fetch_live_weather():

    params = {
        "latitude": ",".join(zones["latitude"].astype(str)),
        "longitude": ",".join(zones["longitude"].astype(str)),
        "hourly": "rain,temperature_2m,relative_humidity_2m,wind_speed_10m,weather_code",
        "past_days": 3,
        "forecast_days": 1,
        "timezone": "Asia/Kolkata"
    }

    response = requests.get(
        "https://api.open-meteo.com/v1/forecast",
        params=params,
        timeout=30
    )
    response.raise_for_status()

    weather_data = response.json()

    if not isinstance(weather_data, list) or len(weather_data) != len(zones):
        raise ValueError("Incomplete weather API response.")

    current_hour = (
        pd.Timestamp.now(tz="Asia/Kolkata")
        .floor("h").tz_localize(None)
    )

    records = []

    for (_, zone), weather in zip(zones.iterrows(), weather_data):

        df = pd.DataFrame(weather["hourly"])
        df["timestamp"] = pd.to_datetime(df.pop("time"))
        df = df[df["timestamp"] <= current_hour].copy()

        df = df.rename(columns={"rain": "rainfall_1hr_mm"})
        df = df.sort_values("timestamp").reset_index(drop=True)

        if len(df) < 48:
            raise ValueError("Insufficient rainfall history.")

        if df["timestamp"].duplicated().any():
            raise ValueError("Duplicate hourly timestamps.")

        if not df["timestamp"].diff().dropna().eq(
            pd.Timedelta(hours=1)
        ).all():
            raise ValueError("Missing hourly weather records.")

        rainfall = df["rainfall_1hr_mm"]

        if not np.isfinite(rainfall).all() or rainfall.lt(0).any():
            raise ValueError("Invalid rainfall measurements.")

        for hours in [3, 6, 24, 48]:
            df[f"rainfall_{hours}hr_mm"] = (
                df["rainfall_1hr_mm"].rolling(hours).sum()
            )

        for column, value in zone.items():
            df[column] = value

        records.append(df)

    history = pd.concat(records, ignore_index=True)

    history = history.dropna(
        subset=selected_features
    ).reset_index(drop=True)

    return history


def generate_risk_results(df):

    result = pd.concat([
        df.copy(),
        calculate_wrs(df[selected_features]),
        predict_ml(df[selected_features])
    ], axis=1)

    result["risk_level"] = classify_risk(
        result["WRS"]
    ).astype(str)

    result["ml_risk_level"] = classify_risk(
        result["ml_wrs"]
    ).astype(str)

    result["risk_label"] = result["risk_level"].map(
        threshold_config["public_risk_labels"]
    )

    result["risk_color"] = result["risk_level"].map(
        threshold_config["risk_colors"]
    )

    return result


def get_historical_events():
    return historical_data["event_catalogue"]


def get_historical_replay(event_id=None):

    if event_id is None:
        return historical_data

    if event_id not in historical_data["events"]:
        raise ValueError("Invalid historical event ID.")

    return {
        "mode": "historical_replay",
        "event_id": event_id,
        "timezone": historical_data["timezone"],
        "experimental": True,
        "primary_score": historical_data["primary_score"],
        "thresholds": historical_data["thresholds"],
        **historical_data["events"][event_id]
    }


def simulate_rainfall(zone_name, intensity, duration,
                      previous_rainfall=0):

    # Validate inputs
    if not np.isfinite([intensity, duration, previous_rainfall]).all():
        raise ValueError("Inputs must be finite.")

    if not 0 <= intensity <= 100:
        raise ValueError("Intensity must be between 0 and 100.")

    if duration not in [1, 3, 6, 12, 24]:
        raise ValueError("Invalid rainfall duration.")

    if previous_rainfall < 0:
        raise ValueError("Previous rainfall cannot be negative.")

    # Select zones
    selected = (
        zones.copy() if zone_name == "All"
        else zones[zones["zone_name"] == zone_name].copy()
    ).reset_index(drop=True)

    if selected.empty:
        raise ValueError("Invalid zone name.")

    # Generate hypothetical rainfall sequence
    sequence = np.concatenate([
        np.zeros(24),
        np.full(24, previous_rainfall / 24),
        np.full(int(duration), intensity)
    ])

    # Calculate rainfall features
    for h in [1, 3, 6, 24, 48]:
        selected[f"rainfall_{h}hr_mm"] = sequence[-h:].sum()

    # Check training ranges
    exceeded_features = [
        feature for feature, limits in training_ranges.items()
        if not selected[feature].between(
            limits["min"], limits["max"]
        ).all()
    ]

    # Run both risk engines
    result = generate_risk_results(selected)

    result["out_of_training_range"] = bool(exceeded_features)
    result["absolute_error"] = abs(
        result["WRS"] - result["ml_wrs"]
    )

    return result, exceeded_features



DISCLAIMER = (
    "Experimental risk assessment, not an official warning "
    "or validated waterlogging forecast."
)

def to_records(df):
    return json.loads(df.to_json(orient="records", date_format="iso"))

def enrich_results(df):
    df = df.copy()

    df["advisory"] = df["risk_level"].map(
        simulator_config["advisories"]
    )

    df["risk_explanation"] = df.apply(
        lambda row: (
            f"Hourly rainfall: {row['rainfall_1hr_mm']:.1f} mm. "
            f"24-hour rainfall: {row['rainfall_24hr_mm']:.1f} mm. "
            f"Estimated risk: {row['risk_label']}. "
            + ("Elevated geographical susceptibility. "
               if row["GSI"] >= 0.5 else "")
            + ("Elevated mapped drainage susceptibility."
               if row["DSI"] >= 0.7 else "")
        ),
        axis=1
    )

    df["out_of_training_range"] = False

    for feature, limits in training_ranges.items():
        df["out_of_training_range"] |= ~df[feature].between(
            limits["min"], limits["max"]
        )

    return df


class PredictionRequest(BaseModel):
    zone_name: str
    rainfall_1hr_mm: float = Field(ge=0, le=5000)
    rainfall_3hr_mm: float = Field(ge=0, le=5000)
    rainfall_6hr_mm: float = Field(ge=0, le=5000)
    rainfall_24hr_mm: float = Field(ge=0, le=5000)
    rainfall_48hr_mm: float = Field(ge=0, le=5000)


class SimulationRequest(BaseModel):
    zone_name: str = "All"
    intensity: float = Field(ge=0, le=100)
    duration: Literal[1, 3, 6, 12, 24]
    previous_rainfall: float = Field(default=0, ge=0, le=2400)


@app.get("/")
def home():
    return {
        "project": "Mumbai RainSafe",
        "version": "1.0.0",
        "documentation": "/docs",
        "disclaimer": DISCLAIMER
    }


@app.get("/health")
def health():
    return {
        "status": "healthy",
        "model_loaded": True,
        "total_zones": len(zones),
        "total_features": len(selected_features),
        "primary_engine": "WRS V2B",
        "ml_engine": "XGBoost Tuned"
    }


@app.get("/zones")
def get_zones():
    return {"zones": to_records(zones)}


@app.post("/predict")
def predict(request: PredictionRequest):

    data = request.model_dump()
    zone_name = data.pop("zone_name")

    selected = zones[
        zones["zone_name"] == zone_name
    ].copy().reset_index(drop=True)

    if selected.empty:
        raise HTTPException(404, "Invalid zone name.")

    rainfall = list(data.values())

    if any(a > b for a, b in zip(rainfall, rainfall[1:])):
        raise HTTPException(
            422, "Rainfall accumulations must be non-decreasing."
        )

    for feature, value in data.items():
        selected[feature] = value

    result = enrich_results(generate_risk_results(selected))

    return {
        "mode": "prediction",
        "primary_score": "WRS V2B",
        "experimental": True,
        "result": to_records(result)[0],
        "disclaimer": DISCLAIMER
    }


@app.get("/historical/events")
def historical_events():
    return {"events": get_historical_events()}


@app.get("/historical")
def historical():
    return get_historical_replay()


@app.get("/historical/{event_id}")
def historical_event(event_id: str):
    try:
        return get_historical_replay(event_id)
    except ValueError as error:
        raise HTTPException(404, str(error))


@app.get("/simulator/config")
def simulation_config():
    return simulator_config


@app.post("/simulate")
def simulate(request: SimulationRequest):
    try:
        result, exceeded = simulate_rainfall(
            request.zone_name,
            request.intensity,
            request.duration,
            request.previous_rainfall
        )

        result = enrich_results(result)

        return {
            "mode": "what_if_simulation",
            "experimental": True,
            "inputs": request.model_dump(),
            "primary_score": "WRS V2B",
            "exceeded_features": exceeded,
            "risk_counts": {
                level: int(result["risk_level"].eq(level).sum())
                for level in risk_order
            },
            "zones": to_records(result),
            "disclaimer": DISCLAIMER
        }

    except ValueError as error:
        raise HTTPException(422, str(error))



from time import monotonic
from threading import Lock

live_cache = {"payload": None, "updated": 0}
cache_lock = Lock()
CACHE_SECONDS = 300


@app.get("/live")
def live():

    with cache_lock:

        if (
            live_cache["payload"] is not None
            and monotonic() - live_cache["updated"] < CACHE_SECONDS
        ):
            return {**live_cache["payload"], "cached": True}

        try:
            history = fetch_live_weather()

            if history["zone_id"].nunique() != 9:
                raise ValueError("Incomplete zone coverage.")

            if not np.isfinite(history[selected_features]).all().all():
                raise ValueError("Invalid weather inputs.")

            if history.duplicated(["zone_id", "timestamp"]).any():
                raise ValueError("Duplicate weather timestamps.")

            for _, group in history.groupby("zone_id"):
                gaps = group["timestamp"].sort_values().diff().dropna()

                if not gaps.eq(pd.Timedelta(hours=1)).all():
                    raise ValueError("Incomplete hourly weather sequence.")

            results = enrich_results(generate_risk_results(history))

            latest = (
                results.sort_values("timestamp")
                .groupby("zone_id").tail(1)
                .sort_values("zone_id")
            )

            if latest["timestamp"].nunique() != 1:
                raise ValueError("Inconsistent zone timestamps.")

            timestamp = latest["timestamp"].max().tz_localize(
                "Asia/Kolkata"
            )

            age = pd.Timestamp.now(tz="Asia/Kolkata") - timestamp

            if age > pd.Timedelta(hours=2) or age < pd.Timedelta(0):
                raise ValueError("Weather timestamp is not current.")

            trends = (
                results.sort_values("timestamp")
                .groupby("zone_id").tail(24)
            )

            payload = {
                "mode": "live",
                "source": "Open-Meteo",
                "timestamp": timestamp.isoformat(),
                "timezone": "Asia/Kolkata",
                "stale": False,
                "cached": False,
                "experimental": True,
                "primary_score": "WRS V2B",
                "risk_counts": {
                    level: int(latest["risk_level"].eq(level).sum())
                    for level in risk_order
                },
                "zones": to_records(latest),
                "trends": to_records(trends),
                "disclaimer": DISCLAIMER
            }

            live_cache["payload"] = payload
            live_cache["updated"] = monotonic()

            return payload

        except Exception:

            fallback = live_cache["payload"]

            if fallback is None:
                fallback = load_json("data/live_dashboard.json")

            return {
                **fallback,
                "mode": "live_fallback",
                "stale": True,
                "cached": True,
                "warning": "Live weather unavailable. Showing older data.",
                "disclaimer": DISCLAIMER
            }
