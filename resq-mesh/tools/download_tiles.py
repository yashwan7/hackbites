"""Fetch tiles only from a source that explicitly permits offline downloads.

The integrated console already has a bundled offline street layer. This optional
lab tool needs --url, --offline-permitted and an identifying --user-agent.
Standard OpenStreetMap raster servers prohibit offline prefetching:
https://operations.osmfoundation.org/policies/tiles/
"""
import argparse
import math
import os
import time
import urllib.request
from urllib.parse import urlparse

OUT = os.path.join(os.path.dirname(__file__), "..", "resq", "city", "tiles")
def validate_source(url, offline_permitted):
    host = (urlparse(url).hostname or "").lower()
    if not offline_permitted or not host or urlparse(url).scheme != "https":
        raise ValueError("An HTTPS source with explicit offline-download permission is required")
    if host == "tile.openstreetmap.org" or host.endswith(".tile.openstreetmap.org"):
        raise ValueError("Standard OpenStreetMap tiles do not permit offline downloads")
    if not all(token in url for token in ("{z}", "{x}", "{y}")):
        raise ValueError("URL must contain {z}, {x}, {y}")



def deg2tile(lat, lon, z):
    n = 2 ** z
    x = int((lon + 180) / 360 * n)
    y = int((1 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2 * n)
    return x, y


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--lat", type=float, default=12.92727)
    ap.add_argument("--lon", type=float, default=77.52622)
    ap.add_argument("--km", type=float, default=4.0, help="half-width of the square area")
    ap.add_argument("--zmin", type=int, default=12)
    ap.add_argument("--zmax", type=int, default=16)
    ap.add_argument("--url", required=True, help="Licensed offline-capable HTTPS tile template")
    ap.add_argument("--offline-permitted", action="store_true", help="Provider terms explicitly permit this download")
    ap.add_argument("--user-agent", required=True, help="Application identifier with your contact URL")
    a = ap.parse_args()
    try:
        validate_source(a.url, a.offline_permitted)
    except ValueError as exc:
        ap.error(str(exc))
    if not (-85 <= a.lat <= 85 and -180 <= a.lon <= 180 and 0 < a.km <= 100 and 0 <= a.zmin <= a.zmax <= 19):
        ap.error("Invalid area or zoom bounds")
    dlat = a.km / 111.0
    dlon = a.km / (111.0 * math.cos(math.radians(a.lat)))
    jobs = []
    for z in range(a.zmin, a.zmax + 1):
        x0, y0 = deg2tile(a.lat + dlat, a.lon - dlon, z)
        x1, y1 = deg2tile(a.lat - dlat, a.lon + dlon, z)
        jobs += [(z, x, y) for x in range(x0, x1 + 1) for y in range(y0, y1 + 1)]
    if len(jobs) > 1500:
        raise SystemExit(f"{len(jobs)} tiles exceeds this tool's request limit; reduce --km or --zmax")
    print(f"{len(jobs)} tiles to fetch")
    for i, (z, x, y) in enumerate(jobs, 1):
        path = os.path.join(OUT, str(z), str(x), f"{y}.png")
        if os.path.exists(path):
            continue
        os.makedirs(os.path.dirname(path), exist_ok=True)
        req = urllib.request.Request(a.url.format(z=z, x=x, y=y), headers={"User-Agent": a.user_agent})
        with urllib.request.urlopen(req, timeout=20) as r, open(path, "wb") as f:
            f.write(r.read())
        if i % 25 == 0:
            print(f"  {i}/{len(jobs)}")
        time.sleep(0.25)
    print("done ->", os.path.abspath(OUT))


if __name__ == "__main__":
    main()
