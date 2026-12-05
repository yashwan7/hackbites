# TRIARCH Command console

> Release context: REsq-mesh emergency coordination is the main product. Read [INTEGRATION.md](INTEGRATION.md) for current ownership, branch inclusion and runtime boundaries. Older scenario-specific text below is supporting history.

The default dashboard at `/` is the TRIARCH Command console. It uses the same local gateway, SQLite history and hash-chained ledger as the hospital console. Open the isolated simulation with `/?mode=demo`. The original hospital console stays at `/?classic=1`, the compact display at `/kiosk`, and the engineering view at `/?mode=demo&tools=1`.

| View | What it shows | Gateway endpoints |
|---|---|---|
| City Command | Offline map with hospitals, pharmacies, blood banks and ambulances around the open SOS (or Room A). Synced list and map, layer toggles, clustering, search across names, services and stock, distance filter, pharmacy categories, blood-group matching with red-cell compatibility, ambulance status, a detail panel with directions, call and actions. | `GET /api/resources`, `POST /api/resources/blood/request`, `POST /api/response/assign` |
| BreatheNet | Room index, both ESP32 nodes with freshness and sequence, recorded trends, alerts, controls, badge drill and the full sensor inventory. | `GET /api/overview`, `GET /api/station`, `GET /api/breathenet/history`, existing control endpoints |
| Emergency Response | Active SOS with live timer, acknowledge, resolve after room check, dispatch offers and assignment, timeline, filterable history and JSON report download. | `/api/response/*`, `/api/breathenet/sos` |
| Carbon Desk | Validated DC power, integrated energy, estimated energy and CO₂e avoided, baseline vs optimized periods and the internal credit ledger. | `/api/station`, `/api/runs/*`, `/api/carbon/*` |
| Trust & Ledger | Chain status, head hash, latest 60 records with link checks, the tamper demonstration and event history. | `/api/ledger/*` |
| AI Copilot | Questions answered from verified gateway facts. Every answer is labelled deterministic or local-AI-selected. A separate brief is computed from current data. | `POST /api/copilot/ask` |

## Data honesty

`GET /api/resources` labels every value with its source.

- **Directory**: The bundled Koramangala names, addresses, phones and hours are unverified listings.
- **Simulation** (`?demo=1`): The simulation supplies hospital capacity, pharmacy stock, blood inventory and blood requests. The UI marks them as simulation.
- **Device mode**: Hospital capacity and blood inventory are `null`, with the source `none`. Pharmacy stock appears only when reported to the gateway with `POST /api/resources/pharmacies/{id}/stock`.
- **Ambulances**: Ambulances are always a simulated fleet. No vehicle-location feed is connected.
- **Distances and ETAs**: Distances are straight-line from the open SOS, or from the building when no SOS is open. ETAs assume 25 km/h. Directions open an external maps app when internet is available.
- **Blood requests**: Requests are refused in device mode (HTTP 409) because no blood bank network is connected.

Example stock report:

```sh
curl -X POST http://127.0.0.1:8000/api/resources/pharmacies/SHOP-MEDPLUS-80FT/stock \
  -H 'Content-Type: application/json' \
  -d '{"items":[{"item":"Normal saline 0.9% 500 mL","category":"emergency","quantity":24,"unit":"bags"}]}'
```

Categories are `general`, `emergency`, `oxygen`, `first_aid` and `burn_care`. Each report is stored with its time and appended to the ledger.

## Real time, offline and configuration

- The console polls the gateway every 5 seconds. WebSocket events (`/ws`) trigger an earlier refresh, and the socket reconnects with exponential backoff. When the gateway is lost, the last snapshot stays visible and actions pause.
- The base map is the bundled offline street extract. Map layers → Online detail tiles adds OpenStreetMap tiles when internet is available. If they fail, the offline map keeps working.
- `VITE_TRIARCH_API` sets the gateway URL for a separately hosted dashboard. `TRIARCH_CORS_ORIGINS` (comma separated) allows extra browser origins on the gateway. Keep the gateway on loopback.
- Schema version 4 adds the `pharmacy_stock` table and indexes on telemetry and ledger kind. The migration is additive (`CREATE … IF NOT EXISTS`).

## Checks

```sh
PYTHONPATH=. .venv/bin/python -m pytest --import-mode=importlib -q tests backend/merge_engine/test_merge_engine.py
npm --prefix dashboard run lint
npm --prefix dashboard run build
```

Last run on Dec 4, 2026:

- 111 passed and 1 skipped, including 15 City Command tests in `tests/test_city_resources.py`.
- oxlint: 0 warnings.
- Vite production build succeeded.
- A Playwright pass ran 17 workflow steps with no page errors. It covered SOS → assign → acknowledge → resolve → report, a blood request, pharmacy filters and medicine search, layer toggles, marker selection, a carbon period, tamper detection and restore, the copilot, a smoke drill and device-mode honesty.
