"""Rebuild the local OpenFreeMap extract from z13 x-y.pbf files (mapbox-vector-tile)."""

import json
from pathlib import Path

from mapbox_vector_tile import decode

output = {}
for path in sorted(Path(".triarch/map").glob("*.pbf")):
    tile = decode(path.read_bytes(), default_options={"y_coord_down": True})
    shapes = []
    for layer in (
        "landcover",
        "landuse",
        "water",
        "waterway",
        "transportation",
        "transportation_name",
        "place",
    ):
        for f in tile.get(layer, {}).get("features", []):
            props = f["properties"]
            kind = props.get("class", "")
            if layer in ("landcover", "landuse") and kind not in (
                "park",
                "grass",
                "wood",
                "forest",
                "garden",
                "cemetery",
                "pitch",
            ):
                continue
            geo = f["geometry"]
            name = (
                props.get("name:en") or props.get("name:latin") or props.get("name", "")
            )
            if layer in ("place", "transportation_name") and not name:
                continue
            shapes.append(
                [
                    layer,
                    kind,
                    geo["type"],
                    geo["coordinates"],
                    name if layer in ("place", "transportation_name") else "",
                ]
            )
    output[path.stem] = shapes
assert len(output) == 9
Path("dashboard/src/data/streets.json").write_text(
    json.dumps(output, separators=(",", ":"))
)
