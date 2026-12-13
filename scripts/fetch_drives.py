#!/usr/bin/env python3
"""Recompute Madbury drive distance and time for the resorts in the snow file.

Coordinates were chosen from OpenStreetMap Nominatim hits on the ski area
(winter-sports area, base lodge, or tramway), not the town center or the summit.
This script routes those stored coordinates again with the public OSRM server.
It prints miles and minutes and does not edit data/snow-report.json.
"""

import json
import urllib.request
from pathlib import Path

UA = "IndyPassNESkiReport/1.0 (weekly snow report; family ski planner)"
ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "data" / "snow-report.json"


def route(home_lat, home_lon, lat, lon):
    url = (
        "https://router.project-osrm.org/route/v1/driving/"
        f"{home_lon},{home_lat};{lon},{lat}?overview=false"
    )
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "application/json"})
    with urllib.request.urlopen(req, timeout=40) as resp:
        payload = json.loads(resp.read().decode())
    if payload.get("code") != "Ok" or not payload.get("routes"):
        raise SystemExit(f"OSRM failed for {lat},{lon}: {payload.get('code')}")
    leg = payload["routes"][0]
    miles = round(leg["distance"] / 1609.344, 1)
    minutes = int(round(leg["duration"] / 60.0))
    return miles, minutes


def main():
    doc = json.loads(DATA.read_text(encoding="utf-8"))
    home = doc["home"]
    print(f"From {home['name']} ({home['lat']}, {home['lon']})")
    for resort in doc["resorts"]:
        miles, minutes = route(home["lat"], home["lon"], resort["lat"], resort["lon"])
        stored = f"{resort['driveMiles']} mi / {resort['driveMinutes']} min"
        fresh = f"{miles} mi / {minutes} min"
        flag = "" if (miles, minutes) == (resort["driveMiles"], resort["driveMinutes"]) else "  CHANGED"
        print(f"{resort['id']:12} stored {stored:22} now {fresh}{flag}")


if __name__ == "__main__":
    main()
