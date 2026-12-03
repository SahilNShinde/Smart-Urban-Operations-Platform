import argparse
import csv
import json
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlsplit


MODEL_PATH = Path(__file__).with_name("borivali-bandra-eta-model.json")
DATA_PATH = Path(__file__).with_name("borivali-bandra-travel-times.csv")


def make_server(port, model_path=MODEL_PATH, data_path=DATA_PATH):
    model = json.loads(model_path.read_text(encoding="utf-8-sig"))
    reverse = json.loads(model_path.with_name("bandra-borivali-eta-model.json").read_text(encoding="utf-8-sig"))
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
    available = {}
    for key in recorded_hours.intersection(model["eta_seconds"].keys() | reverse["eta_seconds"].keys()):
        origin, destination, day, hour = key.split("|")
        available.setdefault((origin, destination, day), []).append(int(hour))

    def route_hours(origin, destination):
        return {
            "origin": {"id": origin, "name": origins[origin]},
            "destination": {"id": destination, "name": destinations[destination]},
            **{day: sorted(available.get((origin, destination, day), ()))
               for day in ("weekdays", "weekends")},
        }

    class Handler(BaseHTTPRequestHandler):
        def respond(self, status, payload):
            body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def do_GET(self):
            request = urlsplit(self.path)
            if request.path == "/zones":
                self.respond(200, {"origins": origins, "destinations": destinations})
                return
            if request.path == "/available-hours":
                params = parse_qs(request.query, keep_blank_values=True)
                if not params:
                    routes = [route_hours(origin, destination)
                              for origin, destination in pairs]
                    self.respond(200, {"timezone": model["local_timezone"], "routes": routes})
                    return
                if params.keys() != {"origin", "destination"} or any(
                    len(values) != 1 for values in params.values()
                ):
                    self.respond(400, {"error": "Provide both origin and destination exactly once."})
                    return
                origin, destination = params["origin"][0], params["destination"][0]
                if (origin, destination) not in pairs:
                    self.respond(400, {"error": "Choose one Borivali zone and one Bandra zone from /zones."})
                    return
                self.respond(200, {"timezone": model["local_timezone"], **route_hours(origin, destination)})
                return
            if request.path != "/eta":
                self.respond(404, {"error": "Use GET /eta, GET /available-hours or GET /zones."})
                return
            params = parse_qs(request.query, keep_blank_values=True)
            required = {"origin", "destination", "day", "hour"}
            if params.keys() != required or any(len(values) != 1 for values in params.values()):
                self.respond(400, {"error": "Provide origin, destination, day and hour exactly once."})
                return
            origin, destination, day, hour = (params[name][0] for name in
                                              ("origin", "destination", "day", "hour"))
            direction = pairs.get((origin, destination))
            if direction is None:
                self.respond(400, {"error": "Choose one Borivali zone and one Bandra zone from /zones."})
                return
            if day not in ("weekdays", "weekends") or hour not in {str(value) for value in range(24)}:
                self.respond(400, {"error": "Use day=weekdays or day=weekends and hour=0 through 23 (IST)."})
                return
            key = "|".join((origin, destination, day, hour))
            if key not in recorded_hours:
                self.respond(404, {"error": "No historical hourly record for this route, day and hour.",
                                   "code": "NO_HOURLY_RECORD"})
                return
            seconds = direction["eta_seconds"].get(key)
            if seconds is None:
                self.respond(404, {"error": "This zone pair has no trained estimate."})
                return
            self.respond(200, {
                "origin": {"id": origin, "name": origins[origin]},
                "destination": {"id": destination, "name": destinations[destination]},
                "day": day, "hour": int(hour), "timezone": model["local_timezone"],
                "eta_seconds": seconds, "eta_minutes": round(seconds / 60, 2),
                "estimate_type": model["target"],
            })

    return ThreadingHTTPServer(("127.0.0.1", port), Handler)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--port", type=int, default=8000)
    args = parser.parse_args()
    with make_server(args.port) as server:
        print(f"ETA API ready at http://127.0.0.1:{server.server_port}", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    main()
