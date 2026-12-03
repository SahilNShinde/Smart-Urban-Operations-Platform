
import os
import requests
from dotenv import load_dotenv

# Load .env from the project root
load_dotenv(os.path.join(os.path.dirname(__file__), "..", ".env"))

# Read Mapbox access token
MAPBOX_TOKEN = os.getenv("MAPBOX_ACCESS_TOKEN")

if not MAPBOX_TOKEN:
    raise ValueError("Mapbox token not found. Check your .env file.")

# Bandra to Borivali coordinates (longitude, latitude)


# All 9 localities in geographical order
localities = [
    ("Bandra", "72.8406,19.0544"),
    ("Santacruz", "72.8410,19.0810"),
    ("Vile Parle", "72.8430,19.1000"),
    ("Andheri", "72.8464,19.1197"),
    ("Jogeshwari", "72.8490,19.1370"),
    ("Goregaon", "72.8526,19.1663"),
    ("Malad", "72.8484,19.1874"),
    ("Kandivali", "72.8510,19.2045"),
    ("Borivali", "72.8567,19.2307"),
]

# Create one continuous route through all localities
coordinates = ";".join(
    coordinate for name, coordinate in localities
)

url = (
    "https://api.mapbox.com/directions/v5/"
    f"mapbox/driving-traffic/{coordinates}"
)

params = {
    "annotations": "congestion_numeric,duration,distance",
    "overview": "full",
    "geometries": "geojson",
    "access_token": MAPBOX_TOKEN
}

try:
    response = requests.get(url, params=params, timeout=60)

    print("HTTP Status:", response.status_code)

    response.raise_for_status()

    data = response.json()

    if not data.get("routes"):
        print("No route found.")
    else:
        route = data["routes"][0]
        legs = route["legs"]

        print("\n========== COMPLETE JOURNEY ==========")
        print("Total distance (km):", round(route["distance"] / 1000, 2))
        print("Total duration (minutes):", round(route["duration"] / 60, 2))
        print("Total legs:", len(legs))

        overall_valid_distance = 0
        overall_total_distance = 0
        overall_weighted_congestion = 0
        overall_valid_segments = 0
        overall_total_segments = 0

        print("\n========== LOCALITY-WISE ANALYSIS ==========")

        for i, leg in enumerate(legs):

            start = localities[i][0]
            end = localities[i + 1][0]

            annotation = leg.get("annotation", {})
            print("Typical duration:", leg.get("duration_typical"))
            print("Available fields:", list(leg.keys()))

            congestion = annotation.get("congestion_numeric", [])
            distances = annotation.get("distance", [])

            valid_segments = [
                (value, distance)
                for value, distance in zip(congestion, distances)
                if value is not None and distance > 0
            ]

            total_segments = len(congestion)
            valid_count = len(valid_segments)

            total_distance = sum(distances)
            known_distance = sum(
                distance for value, distance in valid_segments
            )

            weighted_congestion = None

            if known_distance > 0:
                weighted_congestion = sum(
                    value * distance
                    for value, distance in valid_segments
                ) / known_distance

            print(f"\n{start} TO {end}")
            print("Distance (km):", round(leg["distance"] / 1000, 2))
            print("Duration (minutes):", round(leg["duration"] / 60, 2))
            typical_duration = leg.get("duration_typical")

            if typical_duration is not None and typical_duration > 0:

                print(
                    "Typical duration (minutes):",
                    round(typical_duration / 60, 2)
                )

                delay = leg["duration"] - typical_duration

                delay_percentage = (
                    (leg["duration"] / typical_duration) - 1
                ) * 100

                print("Estimated delay (minutes):", round(delay / 60, 2))
                print("Estimated delay (%):", round(delay_percentage, 2))

            else:
                print("Typical duration: Not available")
            print("Total segments:", total_segments)
            print("Segments with traffic data:", valid_count)

            if total_segments > 0:
                print(
                    "Segment coverage (%):",
                    round(valid_count / total_segments * 100, 2)
                )

            if total_distance > 0:
                print(
                    "Distance coverage (%):",
                    round(known_distance / total_distance * 100, 2)
                )

            if weighted_congestion is not None:
                print(
                    "Average congestion (0-100):",
                    round(weighted_congestion, 2)
                )
            else:
                print("Average congestion: Not available")

            overall_valid_distance += known_distance
            overall_total_distance += total_distance
            overall_valid_segments += valid_count
            overall_total_segments += total_segments

            if weighted_congestion is not None:
                overall_weighted_congestion += (
                    weighted_congestion * known_distance
                )

        print("\n========== OVERALL TRAFFIC COVERAGE ==========")

        print("Total segments:", overall_total_segments)
        print("Segments with traffic data:", overall_valid_segments)

        if overall_total_segments > 0:
            print(
                "Segment coverage (%):",
                round(
                    overall_valid_segments / overall_total_segments * 100,
                    2
                )
            )

        if overall_total_distance > 0:
            distance_coverage = (
                overall_valid_distance / overall_total_distance
            ) * 100

            print("Distance coverage (%):", round(distance_coverage, 2))

        if overall_valid_distance > 0:
            final_congestion = (
                overall_weighted_congestion / overall_valid_distance
            )

            print(
                "Distance-weighted congestion (0-100):",
                round(final_congestion, 2)
            )
        else:
            print("Overall congestion: Not available")

except requests.exceptions.RequestException as error:
    print("API request failed:", error)
