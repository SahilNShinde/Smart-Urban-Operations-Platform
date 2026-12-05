import argparse
import csv
import json
import re
from collections import defaultdict
from pathlib import Path
from statistics import mean, median


def zones(path, name):
    features = json.loads(path.read_text(encoding="utf-8-sig"))["features"]
    pattern = re.compile(rf"\b{name}\s+(East|West)\b", re.IGNORECASE)
    return {
        item["properties"]["MOVEMENT_ID"]: item["properties"]["DISPLAY_NAME"]
        for item in features
        if pattern.search(item["properties"]["DISPLAY_NAME"])
    }


def extract(root, origin_name, destination_name):
    shape = root / "shapefile" / "mumbai_hexclusters.json"
    origins, destinations = zones(shape, origin_name), zones(shape, destination_name)
    rows = []
    for quarter in (2, 3, 4):
        for day in ("Weekdays", "Weekends"):
            path = root / "movement" / f"mumbai-hexclusters-2019-{quarter}-Only{day}-HourlyAggregate.csv"
            with path.open(encoding="utf-8-sig") as handle:
                reader = csv.reader(handle)
                header = next(reader)
                if header[:4] != ["sourceid", "dstid", "hod", "mean_travel_time"]:
                    raise ValueError(f"Unexpected CSV header in {path}")
                for row in reader:
                    if row[0] in origins and row[1] in destinations:
                        seconds = float(row[3])
                        if 0 < seconds < float("inf"):
                            rows.append((quarter, row[0], row[1], day.lower(), int(row[2]), seconds))
    return rows, origins, destinations


def fit(rows):
    buckets = [defaultdict(list) for level in range(3)]
    for _, origin, destination, day, hour, seconds in rows:
        for bucket, key in zip(buckets, ((origin, destination, day, hour),
                                        (origin, destination, day), (origin, destination))):
            bucket[key].append(seconds)
    return [{key: (median(values), len(values)) for key, values in bucket.items()}
            for bucket in buckets]


def estimate(model, key, prior):
    hourly, daily, pair = model
    base = daily.get(key[:3]) or pair.get(key[:2])
    if base is None:
        return None
    if prior is None or key not in hourly:
        return base[0]
    value, count = hourly[key]
    return (count * value + prior * base[0]) / (count + prior)


def score(model, rows, prior):
    errors = []
    for _, origin, destination, day, hour, seconds in rows:
        prediction = estimate(model, (origin, destination, day, hour), prior)
        if prediction is not None:
            errors.append(abs(prediction - seconds) / 60)
    if not errors:
        raise ValueError("No held-out rows have a zone pair seen in training")
    errors.sort()
    return {"rows": len(rows), "scored": len(errors),
            "mae_minutes": round(mean(errors), 4),
            "p90_error_minutes": round(errors[(9 * len(errors) - 1) // 10], 4)}


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("uber_folder", type=Path)
    parser.add_argument("--reverse", action="store_true")
    args = parser.parse_args()
    origin, destination = ("Bandra", "Borivali") if args.reverse else ("Borivali", "Bandra")
    prefix = f"{origin.lower()}-{destination.lower()}"
    rows, origins, destinations = extract(args.uber_folder, origin, destination)
    periods = {quarter: [row for row in rows if row[0] == quarter] for quarter in (2, 3, 4)}
    initial = fit(periods[2])
    candidates = (None, 0, 0.5, 1, 2, 4)
    validation = [(prior, score(initial, periods[3], prior)) for prior in candidates]
    best = min(validation, key=lambda item: item[1]["mae_minutes"])[0]
    held_out = fit(periods[2] + periods[3])
    final = fit(rows)
    artifact = {
        "direction": f"{origin} to {destination}",
        "target": "historical passenger-car zone-to-zone travel time in seconds",
        "source": "https://doi.org/10.5281/zenodo.10479336",
        "license": "CC BY-NC 4.0",
        "limitations": "2019 hourly aggregates; no ambulance labels, live traffic, or road-level paths.",
        "local_timezone": "Asia/Kolkata",
        "origin_zones": origins,
        "destination_zones": destinations,
        "prior_weight": best,
        "validation_2019_q3": [{"prior_weight": prior, **metrics} for prior, metrics in validation],
        "test_2019_q4": {"selected_model": score(held_out, periods[4], best),
                         "day_type_median_baseline": score(held_out, periods[4], None)},
        "production_refit": "2019 Q2–Q4",
        "rows_by_quarter": {quarter: len(items) for quarter, items in periods.items()},
        "prediction_key": "origin_id|destination_id|weekdays_or_weekends|hour_0_to_23",
        "eta_seconds": {
            "|".join(map(str, key)): round(estimate(final, key, best), 2)
            for origin, destination in sorted(final[2])
            for day in ("weekdays", "weekends")
            for hour in range(24)
            for key in [(origin, destination, day, hour)]
        },
    }
    directory = Path(__file__).resolve().parent
    with (directory / f"{prefix}-travel-times.csv").open("w", newline="", encoding="utf-8") as handle:
        writer = csv.writer(handle)
        writer.writerow(("quarter_2019", "origin_id", "destination_id", "day_type", "local_hour", "mean_travel_seconds"))
        writer.writerows(rows)
    (directory / f"{prefix}-eta-model.json").write_text(
        json.dumps(artifact, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({"rows": artifact["rows_by_quarter"], "prior": best, "test": artifact["test_2019_q4"]}))


if __name__ == "__main__":
    main()
