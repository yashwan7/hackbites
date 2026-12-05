# Continue REsq-mesh in TRIARCH

Start from `main` after this integration. Read [INTEGRATION.md](INTEGRATION.md), then the root README and wiring holds. REsq-mesh emergency coordination is the main workflow; BreatheNet provides sensor context, NXP provides connectivity analysis, and energy is secondary.

| Area | Source and responsibility |
|---|---|
| Default console | `dashboard/src/command/`; City Command → Emergency Response |
| Focused room console | `dashboard/src/App.jsx`, `consoleState.js`, `station.css` |
| Integrated gateway | `backend/merge_engine/service.py`, `backend/triarch_hub/` |
| Signed hardware contract | `/api/ingest` and `backend/triarch_hub/security.py` |
| NXP | `firmware/nxp-connectivity/`; do not replace with a safety/servo controller |
| Standalone MQTT lab | `resq-mesh/`; separate ports, stores, messages and test suite |
| Wiring | `docs/wiring/`; owner-reported connected parts are in INTEGRATION.md |

## Next work

1. Deploy the new integrated console to UNO Q with backup and health checks. Git merge/push alone does not deploy it.
2. Implement one read/write NXP serial owner in UNO Q; forward heartbeat to continuity and match each result to its node/window. Validate the direct powered-hub connection and recovery.
3. Capture ESP RSSI, sequences and matched probe timing. Freeze the six-feature acquisition statistics, then collect labelled sessions. Keep prediction unavailable until a trained artifact and held-out validation exist.
4. Audit existing ESP connections against the pin table. Confirm MQ7 heater/interface, ACS712 variant, 12 V fan current and TFT controller before powering or coding those paths. Never substitute MQ3 assumptions or missing values into the device path.
5. If the MQTT transport is adopted, implement an explicit adapter with source/freshness labels, authenticated messages, durable replay state and end-to-end tests. Do not forward unsigned lab readings into `/api/ingest` or invent RFID occupancy.
6. Check the entire demo on actual hardware. Browser `/kiosk` and `/mini` views do not prove a physical SPI display works.

Create new feature branches from updated main. Preserve keys, databases and private logs outside Git. Use fixed, labelled fixtures for software tests and actual measurements for hardware claims.
