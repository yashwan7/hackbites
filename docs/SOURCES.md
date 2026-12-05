# Sources and attribution

- [REsq-mesh](https://github.com/yashwan7/REsq-mesh/tree/6388d1b) supplied the compatibility service, clinical merge, dispatch and resource fixtures, supporting modules, model and inherited tests. The upstream MIT notice is retained in LICENSE.
- [Carbon-Mesh](https://github.com/yashwan7/Carbon-Mesh) supplied the [wire signing convention](https://github.com/yashwan7/Carbon-Mesh/blob/main/hub/ledger/security.py) and [chain format](https://github.com/yashwan7/Carbon-Mesh/blob/main/hub/ledger/chain.py). TRIARCH implements the combined room, accounting and drill logic locally.
- The owner supplied the BreatheNet design, scoring weights, assumed electricity factor, illustrative wallet conversion and original integration proposal. The [Bureau of Energy Efficiency carbon market overview](https://beeindia.gov.in/show_content.php?lang=1&level=1&lid=294&ls_id=116) describes the actual scheme. TRIARCH has no registry integration.
- The bundled street extract in `dashboard/src/data/streets.json` contains [OpenStreetMap contributor data](https://www.openstreetmap.org/copyright) under [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/), served by [OpenFreeMap](https://openfreemap.org/) using the [OpenMapTiles schema](https://openmaptiles.org/). The derived street database is distributed under ODbL 1.0. Keep map attribution visible. The app's MIT notice does not replace the map data licence.

## Map rebuild

The checked-in JSON is sufficient at runtime. For a refresh, install the optional Python package `mapbox-vector-tile`. Obtain the public URL template from [OpenFreeMap TileJSON](https://tiles.openfreemap.org/planet). The original extract used version `20261122_124456_pt`. Download decompressed vector tiles at zoom 13 for x 5861–5863 and y 3798–3800. Save the nine files under `.triarch/map` as `x-y.pbf`, then run `python scripts/pack_map.py` and rebuild the dashboard. Outside the extract a local grid remains. Straight connector lines on the map indicate proximity only.

[ResiLink Grid](https://github.com/yashwan7/resilink-grid) is a design reference for local decisions, evidence and staff coordination. TRIARCH’s current workflow covers a room incident and facilities measurements. The ResiLink patient and doctor applications are separate projects.
