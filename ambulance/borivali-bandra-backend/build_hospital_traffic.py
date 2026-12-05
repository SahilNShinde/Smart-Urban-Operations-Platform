"""Extract observed hourly medians for trips from model zones to the three demo sites."""
import argparse
import csv
import json
from collections import defaultdict
from pathlib import Path
from statistics import median

from shapely.geometry import Point, shape

SITES = [(72.8286, 19.0509), (72.8251, 19.1312), (72.8567, 19.2288)]
DATA = Path(__file__).resolve().parent


def build(root):
    features = json.loads((root / "shapefile/mumbai_hexclusters.json").read_text(encoding="utf-8-sig"))["features"]
    destinations = {}
    for coordinates in SITES:
        point = Point(*coordinates)
        matches = [f for f in features if shape(f["geometry"]).covers(point)]
        if len(matches) != 1:
            raise ValueError(f"Expected one hospital zone at {coordinates}")
        feature = matches[0]
        destinations[feature["properties"]["MOVEMENT_ID"]] = feature
    model = json.loads((DATA / "borivali-bandra-eta-model.json").read_text())
    origins = model["origin_zones"].keys() | model["destination_zones"].keys()
    buckets = defaultdict(list)
    for quarter in (2, 3, 4):
        for day in ("Weekdays", "Weekends"):
            path = root / "movement" / f"mumbai-hexclusters-2019-{quarter}-Only{day}-HourlyAggregate.csv"
            with path.open(encoding="utf-8-sig", newline="") as source:
                rows = csv.reader(source)
                next(rows)
                for origin, dest, hour, seconds, *_ in rows:
                    if origin in origins and dest in destinations and 0 < float(seconds) < float("inf"):
                        buckets[f"{origin}|{dest}|{day.lower()}|{hour}"].append(float(seconds))
    data = {
        "source": model["source"], "license": model["license"],
        "features": list(destinations.values()),
        "eta_seconds": {key: median(values) for key, values in sorted(buckets.items())},
    }
    (DATA / "hospital-zone-traffic.json").write_text(json.dumps(data, indent=2) + "\n")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("uber_folder", type=Path)
    build(parser.parse_args().uber_folder)
