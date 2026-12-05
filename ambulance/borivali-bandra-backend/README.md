# Borivali ↔ Bandra ETA backend

This standalone Python API serves historical Mumbai car travel-time estimates. It requires Python 3 and uses the standard library. Run it from the separate backend folder.

## 1. Start the API

```powershell
Set-Location -LiteralPath './ambulance/borivali-bandra-backend'
python .\borivali_bandra_api.py --port 8766
```

Run these commands from the repository root. Wait for `ETA API ready at http://127.0.0.1:8766`. Keep this PowerShell window open and run the API checks in a second window. If the port is already in use, stop the previous API with `Ctrl+C` in its window and try again.

## 2. Check available hours

```powershell
curl.exe --noproxy "*" --max-time 5 "http://127.0.0.1:8766/available-hours"
curl.exe --noproxy "*" --max-time 5 "http://127.0.0.1:8766/available-hours?origin=104&destination=471"
curl.exe --noproxy "*" --max-time 5 "http://127.0.0.1:8766/zones"
```

The first command lists 72 directional zone pairs. The second lists hours for Link Road, Borivali West → Carter Road, Bandra West. Expect `weekdays: [18]` and `weekends: []`. Hours are IST in 24-hour format. An empty list means no ETA is available for that day type. The third command lists zone IDs and names.

## 3. Test three routes

All tests start from Link Road, Borivali West (zone 104).

```powershell
curl.exe --noproxy "*" -i --max-time 5 "http://127.0.0.1:8766/eta?origin=104&destination=471&day=weekdays&hour=18"
curl.exe --noproxy "*" -i --max-time 5 "http://127.0.0.1:8766/eta?origin=104&destination=584&day=weekdays&hour=9"
curl.exe --noproxy "*" -i --max-time 5 "http://127.0.0.1:8766/eta?origin=104&destination=578&day=weekdays&hour=9"
```

| Destination | Weekday time (IST) | Expected HTTP status | Expected ETA |
|---|---|---|---|
| Carter Road, Bandra West (471) | 6 PM | 200 | 96.36 min |
| Station Road, Bandra East (584) | 9 AM | 200 | 76.44 min |
| Kher Wadi Road, Bandra East (578) | 9 AM | 200 | 74.60 min |

Check the missing-hour case on Carter Road:

```powershell
curl.exe --noproxy "*" -i --max-time 5 "http://127.0.0.1:8766/eta?origin=104&destination=471&day=weekdays&hour=9"
```

Expect HTTP 404 with `NO_HOURLY_RECORD`. The API does not return an ETA for that hour.

## 4. Test Bandra → Borivali

```powershell
curl.exe --noproxy "*" --max-time 5 "http://127.0.0.1:8766/available-hours?origin=584&destination=104"
curl.exe --noproxy "*" -i --max-time 5 "http://127.0.0.1:8766/eta?origin=584&destination=104&day=weekdays&hour=9"
curl.exe --noproxy "*" -i --max-time 5 "http://127.0.0.1:8766/eta?origin=578&destination=183&day=weekdays&hour=18"
curl.exe --noproxy "*" -i --max-time 5 "http://127.0.0.1:8766/eta?origin=634&destination=614&day=weekdays&hour=9"
```

The three ETA requests should return HTTP 200 with 41.61, 85.41, and 31.54 minutes respectively.

## Files

- `borivali_bandra_api.py`: local API server.
- `borivali-bandra-eta-model.json`: trained ETA lookup model.
- `borivali-bandra-travel-times.csv`: source records used to verify available hours.
- `bandra-borivali-eta-model.json` and `bandra-borivali-travel-times.csv`: reverse-direction model and records. Use `--reverse` with the training script to regenerate them.
- `borivali-bandra-hourly-eta-check.csv`: held-out comparison against recorded historical averages.
- `train_borivali_bandra.py`: reproducible training script.

Keep the API, both model JSON files, and both travel-times CSV files in the same folder. Estimates come from 2019 historical car travel-time averages. Validation used historical averages from the fourth quarter of 2019. Validation against actual ambulance trips remains pending.

## Data and license

Source data is credited to Uber (producer) and Prottoy Akbar, Victor Couture, Gilles Duranton, and Adam Storeygard (data collectors). The repository includes a filtered subset of hourly Mumbai records and the model and evaluation files derived from those records. Those CSV and ETA model JSON files are shared under [CC BY-NC 4.0](https://creativecommons.org/licenses/by-nc/4.0/). [Uber Movement dataset on Zenodo](https://doi.org/10.5281/zenodo.10479336)

To regenerate the two models, download and extract the source archive, then run the following from this directory with the path to the extracted `uber` folder.

```powershell
$dataset = 'C:/path/to/uber'
python ./train_borivali_bandra.py $dataset
python ./train_borivali_bandra.py $dataset --reverse
```

The decision engine also uses `traffic-zones.geojson`, the 13 matching polygons extracted from the same Uber Movement Mumbai hexcluster file. The source attribution and CC BY-NC 4.0 terms above apply.
