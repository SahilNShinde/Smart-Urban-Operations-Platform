
import requests
import sys
from pathlib import Path

sys.path.append(str(Path(__file__).resolve().parent.parent))

from traffic_module import get_traffic_data

def get_integrated_eta():
    # Mapbox live traffic for Borivali to Bandra
    traffic = get_traffic_data(
        "72.8406,19.0544",
        "72.8567,19.2307"
    )

    # Historical ML prediction
    response = requests.get(
        "http://127.0.0.1:8000/eta",
        params={
            "origin": "104",
            "destination": "471",
            "day": "weekdays",
            "hour": 18
        },
        timeout=30
    )
    response.raise_for_status()
    ml = response.json()

    return {
        "route": "Borivali West to Bandra West",
        "distance_km": traffic["distance_km"],
        "live_mapbox_eta_min": traffic["traffic_duration_min"],
        "traffic_level": traffic["traffic_level"],
        "traffic_label": traffic["traffic_label"],
        "historical_ml_eta_min": ml["eta_minutes"]
    }


if __name__ == "__main__":
    result = get_integrated_eta()
    print("\nINTEGRATED TRAFFIC + ML ETA")
    for key, value in result.items():
        print(f"{key}: {value}")
