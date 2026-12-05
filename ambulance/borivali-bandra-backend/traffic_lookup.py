import csv
import json


def load_traffic_tables(model_path, data_path):
    model = json.loads(model_path.read_text(encoding="utf-8"))
    reverse = json.loads(model_path.with_name("bandra-borivali-eta-model.json").read_text(encoding="utf-8"))
    directions = (model, reverse)
    pairs = {(origin, destination): direction
             for direction in directions
             for origin in direction["origin_zones"]
             for destination in direction["destination_zones"]}
    origins = model["origin_zones"] | reverse["origin_zones"]
    destinations = model["destination_zones"] | reverse["destination_zones"]
    recorded_hours = set()
    for path in (data_path, data_path.with_name("bandra-borivali-travel-times.csv")):
        with path.open(encoding="utf-8", newline="") as handle:
            recorded_hours.update(
                "|".join((row["origin_id"], row["destination_id"], row["day_type"], row["local_hour"]))
                for row in csv.DictReader(handle)
            )
    return model, reverse, pairs, origins, destinations, recorded_hours
