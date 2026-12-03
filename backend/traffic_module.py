
import os
import requests
from dotenv import load_dotenv

load_dotenv(os.path.join(os.path.dirname(__file__), "..", ".env"))

MAPBOX_TOKEN = os.getenv("MAPBOX_ACCESS_TOKEN")


def get_traffic_data(point_a, point_b):

    coordinates = f"{point_a};{point_b}"

    url = (
        "https://api.mapbox.com/directions/v5/"
        f"mapbox/driving-traffic/{coordinates}"
    )

    params = {
        "access_token": MAPBOX_TOKEN,
        "overview": "full",
        "annotations": "congestion_numeric,duration,distance"
    }

    response = requests.get(url, params=params, timeout=30)
    response.raise_for_status()

    data = response.json()

    if not data.get("routes"):
        raise ValueError("No route found.")

    route = data["routes"][0]

    traffic_duration = route["duration"]
    typical_duration = route.get("duration_typical")

    if not typical_duration or typical_duration <= 0:
        raise ValueError("Typical duration unavailable.")

    delay_percentage = (
        (traffic_duration - typical_duration)
        / typical_duration
    ) * 100

    # Provisional traffic categories
    if delay_percentage < 25:
        traffic_label = 0
        traffic_level = "Low"

    elif delay_percentage < 75:
        traffic_label = 0.5
        traffic_level = "Medium"

    else:
        traffic_label = 1
        traffic_level = "High"

    return {
        "distance_km": round(route["distance"] / 1000, 2),
        "traffic_duration_min": round(traffic_duration / 60, 2),
        "typical_duration_min": round(typical_duration / 60, 2),
        "delay_percentage": round(delay_percentage, 2),
        "traffic_level": traffic_level,
        "traffic_label": traffic_label
    }


if __name__ == "__main__":

    bandra = "72.8406,19.0544"
    borivali = "72.8567,19.2307"

    result = get_traffic_data(bandra, borivali)

    print("\nTRAFFIC MODULE RESULT")
    for key, value in result.items():
        print(f"{key}: {value}")
