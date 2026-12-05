# REsq-mesh MQTT transport lab

This is Claude's standalone transport demonstration inside the TRIARCH repository. **The default integrated REsq-mesh application is launched from the [repository root](../README.md).** This lab preserves the MQTT gateway, city console, simulator, reference score, tests and teammate work without replacing the actual board assignments.

## Run locally

From `TRIARCH/resq-mesh`:

```sh
python3 -m venv .venv
. .venv/bin/activate
pip install -r requirements.txt
mosquitto -c mosquitto.conf -v  # terminal 1
python -m resq.gateway         # terminal 2: http://127.0.0.1:8200
python -m resq.city            # terminal 3: http://127.0.0.1:8300
python -m resq.sim             # terminal 4: explicit simulation
```

Use a separate terminal for each long-running command. On macOS the broker may be at `/opt/homebrew/opt/mosquitto/sbin/mosquitto`; add that directory to PATH for the tests. No background broker service is required.

Simulator keys: `n` normal, `g` gas fixture, `f` flame fixture, `o` overload fixture, `d` distress fixture, `i`/`x` simulated check-in/out, `r` reset, `forge`, `replay`, `q`. `python -m resq.sim --script quick` runs the fixed smoke-test sequence. These inputs are deliberately simulated and must not be presented as physical readings.

`python -m pytest --import-mode=importlib -q tests` runs the lab suite, including a real broker/HTTP/WebSocket integration when Mosquitto is available.

## Runtime boundaries

| Component | Default | Meaning |
|---|---|---|
| Broker | 127.0.0.1:1883 | Loopback software lab, anonymous MQTT |
| Building gateway | 127.0.0.1:8200 | Lab snapshots, event log and compact browser page |
| City console | 127.0.0.1:8300 | Simulated resource matching and acknowledgement |
| Database directory | ~/.resq-lab | Separate from the integrated gateway databases |
| Key | development fixture | `RESQ_KEY` replaces it; never commit device keys |
| Coordinates | fixture at 12.92727, 77.52622 | `RESQ_LAT`/`RESQ_LON` are explicit configuration, not a GPS measurement |

`RESQ_BROKER`, `RESQ_BROKER_PORT`, `RESQ_BUILDING`, `RESQ_GATEWAY_PORT`, `RESQ_CITY_PORT`, `RESQ_DATA_DIR` and `RESQ_BIND_HOST` configure the processes. A real LAN installation requires its own authenticated transport/access setup; do not treat the supplied localhost configuration as a physical deployment recipe.

Optional Ollama uses `RESQ_OLLAMA_URL`, `RESQ_OLLAMA_MODEL` and `RESQ_OLLAMA_TIMEOUT`. Generated summaries are labelled AI and remain unvalidated text. If unavailable, a deterministic summary reports the simulated decisions. Neither path establishes actuator feedback or a medical recommendation.

## Compatibility and evidence

- [CONTRACT.md](CONTRACT.md) describes **this simulator's v1 wire format**, not a frozen physical firmware contract. The integrated REST API has different signatures and fields.
- Actual boards and ownership are in [the integration review](../docs/INTEGRATION.md). NXP remains the connectivity processor. MQ3 and vent/door servos in this simulator are historical fixtures. MQ7 calibration and heater control need separate review.
- Hospitals, blood banks, units and capacity in `registry.json` are simulated. Assignment and acknowledgement are local software messages; no hospital or vehicle is contacted.
- Replay state and resource reservations are in process memory. SQLite is an event log, not complete crash recovery. An old SOS can be accepted after process restart; this must be fixed before unattended deployment.
- The lab's 30-second quiet-gap rule can reject a legitimate retry after a long outage. It does not prove indefinite offline delivery.
- Node-online messages are unverified observations. A recent signature proves possession of a shared key, not sensor calibration or actuator movement.
- Map tiles are optional. The default integrated console already includes an offline street layer. For this lab, use licensed offline tiles in `resq/city/tiles` or a source explicitly permitting downloads. Standard OpenStreetMap raster servers prohibit prefetching: [tile policy](https://operations.osmfoundation.org/policies/tiles/). The download helper now requires an explicit permitted source.

Libraries retain their bundled licenses. No hardware response-time, citywide connectivity, medical outcome or model-accuracy claim is established by these software tests.
