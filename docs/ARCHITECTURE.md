# REsq-mesh architecture · TRIARCH integration

**Scope** · One building/room observation source feeds a signed emergency record and a city response console. Health and connectivity lead the project; energy evidence supports it. The resource network is a labelled demonstration. Room A is the current example location, not a hostel-only target market. [Current integration decisions](INTEGRATION.md).

## Design lineage

REsq-mesh contributes the signed capsule and incident coordination code. ResiLink Grid informs the local rules and staff handoff design. BreatheNet supplies room sensing. Carbon-Mesh informs record integrity and measurement history. The public workflow combines those ideas around one question. **Has someone responded to the room alert, and what evidence can the next shift inspect?** [Sources](SOURCES.md)

## Runtime and proposed hardware

Solid edges describe the running software. Dashed edges show planned physical paths or optional inputs. See the [wiring review](wiring/README.md) for the conditional terminal schedule.

```mermaid
flowchart LR
  A[ESP32 A · room] -. signed local Wi-Fi .-> I
  B[ESP32 B · corridor and fan] -. signed local Wi-Fi .-> I
  N[NXP FRDM-MCXN236] <-. LINK/1 request · PRED/1 reply · heartbeat over USB VCOM via powered hub .-> M[NXP host · single serial owner]
  subgraph Gateway[Python gateway · laptop now or UNO Q Linux]
    I[Validate node and sample] --> R[Room rules]
    R --> S[One active SOS]
    I --> E[Validated DC intervals]
    S --> D[(SQLite history)]
    E --> D
    D --> V[Station and report API]
    I --> L[Link windows · six metrics]
    L --> M
    M --> D
    M --> H[Continuity API]
    L --> C[Connectivity and evidence API]
  end
  V --> U[REsq-mesh City Command · Response · Energy evidence]
  H --> U
  C --> U
  V -. proposed Bridge .-> T[UNO Q STM32 and SPI touch panel]
  X[Explicit simulation] --> Y[Same rules with separate drill database]
  Y --> U
```

| Owner | Inputs and purpose | Evidence boundary |
|---|---|---|
| ESP32 A, node_breathe_1 | MQ135 trend, DHT11 temperature and humidity, flame input, LDR, RC522 staff badge. OLED and red LED are assigned. No servo is required for this milestone. | Raw counts have no pollutant units. A badge event records a local action. |
| ESP32 B, node_breathe_2 | Connected inventory: NEO-6 GPS, sound, ultrasonic, IR obstacle, PIR, MQ7, relay, ACS712 and reported 12 V / 0.8 A fan. Manual button, water probe and planter moisture remain optional inventory channels; their connection is not confirmed. | Motion and distance are inspection cues. No identity, occupancy count, speech recording or fall inference. Soil stays in maintenance details. |
| Experimental MQ7 on B | The owner reports it connected. Its raw channel is experimental; heater and voltage-interface checks remain unverified, so do not power this channel until those checks pass. | The owner has two MQ sensors in total. MQ3 exists only for compatibility with older packets and drills. |
| UNO Q | Linux owns time, storage, rules and browser assets. STM32 panel interface is proposed. | The new console needs a separate board deployment. The browser kiosk works independently. |
| FRDM-MCXN236 | Connectivity feature request/reply processor and heartbeat; trained int8 model pending. | A progressing sender proves only that the reader recently observed advancing frames. [Continuity](CONTINUITY.md) |

A private LAN with a working access point is the planned transport. WAN loss, loss of that LAN and gateway power loss are distinct tests. The ESP-01 and optional radios are spares. The running laptop server binds to loopback. Before shared access, provide operator authentication, transport protection and a restricted local deployment. Never use real patient data.

## Data path and missing evidence

1. One FastAPI worker serves the React build and API. Device mode is the default. The browser uses `?mode=demo` to request `?demo=1` explicitly. Hardware and simulation use separate SQLite files. The simulation advances through local drill ticks. Its outage switch is a rehearsal flag. A device SOS can still surface while the drill is open.
2. Sync node clocks against `GET /api/time`. Send `node, seq, ts, payload, sig` to `POST /api/ingest` or a packets array to `/api/ingest/batch`. Time is Unix seconds. Persist monotonically increasing per-node sequence numbers across restarts. Use the canonical HMAC implementation in backend/triarch_hub/security.py and separate locally provisioned TRIARCH_KEY_1 and TRIARCH_KEY_2. Never commit keys. The gateway rejects invalid signatures, repeats, older timestamps and invalid fields. A successful upload differs from a fresh reading.
3. `GET /api/station` projects whitelisted fields. Device samples outside a 20-second window lose their displayed values. Warming, stale, missing, false and measured zero remain distinct. GPS appears only with an explicit fix and coordinate pair. A missing value displays a dash. Legacy location anchors, sample dispatch resources and illustrative carbon calculations belong to engineering tools.
4. The relative room index requires a ready pair within 15 seconds, climate and flame inputs, MQ135 and sound with references. Supply references in signed packets or record a reference through `POST /api/breathenet/calibrate` after personally establishing stable conditions. Recheck with the next complete pair. The deductions and prototype thresholds live in breathenet_engine.py. This index has no clinical interpretation. Show the individual evidence. Keep the SOS path usable even with an incomplete index.
5. The console polls the station and refreshes on WebSocket updates. On gateway loss it labels retained values as a snapshot and pauses writes. A completely unavailable gateway cannot accept new actions. The optional NXP status request is independent. Physical command replies carry hold. A proposed action and observed actuator feedback are distinct.
6. SQLite schema v4 stores state, node high-water marks, an append-only hash chain, incident archive, measurement runs and validated DC intervals. Back up the database and matching signing material together using a consistent SQLite backup. Preserve existing records on migration. Previously discarded closed history cannot be reconstructed. Local integrity checks depend on the trusted gateway and its keys.

## Response contract

All paths below start with /api. Apply the same source selector to every request in a workflow. Use a named incident ID for transitions so a late action cannot clear a replacement incident.

| Method and path | Meaning |
|---|---|
| POST /breathenet/sos | Open or update the local SOS. A signed button press can also trigger it. Repeated qualifying environmental observations can open an alert. |
| GET /response/incidents | Newest first. Each summary has id, status, opened_at, closed_at and category. |
| POST /response/incidents/{id}/acknowledge | Record staff acknowledgement. The alert stays active. |
| POST /response/incidents/{id}/resolve | Send `{"checked":true}` after a room check. Requires acknowledgement. Critical observations block resolution. Environmental incidents also require fresh noncritical room evidence. |
| GET /response/incidents/{id}/report | Return schema version 1 or 404 for an unknown ID. Download as triarch-incident-{id}.json. |

The opaque SOS ID persists across restart. Status moves from open to acknowledged to resolved. The opening category stays fixed. UTC report times use second precision and a trailing Z. Timeline entries contain timestamp, kind and label. Only actual events appear, once each, in chronological order. Optional assignment belongs to the legacy drill. Integrity reports the stored capsule signature check and current ledger check at export. Share the filtered report only. Raw compatibility endpoints and the local database can contain additional fields. No external service is contacted by an SOS.

## Energy and engineering boundaries

The Energy page reads validated intervals through the station. A difference is conditional on comparable operating periods. [Calculation and worked example](ENERGY_EVIDENCE.md)

The next demo milestone adds inspectable ESP-to-gateway link measurements and an NXP connectivity inference result, with focused TFT pages. [Screen layout, serial responsibility and model evidence plan](DEMO_PLAN.md)

The default REsq-mesh Command UI brings city resources, room observations, response, integrity and optional energy evidence together. City resources carry provenance; simulated dispatch is labelled. The classic room console and engineering tools remain available through explicit routes. The separate MQTT lab in `resq-mesh/` is not wire-compatible with the signed REST ingestion path. Follow [handoff and release checks](HANDOFF.md) before device integration.


## Connectivity brain

The gateway computes six link metrics per ESP32 node from signed packets. These are RSSI, delivery ratio, RTT, jitter, max loss burst and availability. Each metric shows the method behind it, and is `null` when its inputs are missing. `python -m backend.triarch_hub.nxp_host <vcom>` is the only process that opens the NXP port. It turns heartbeats into continuity state, sends one `TRIARCH-LINK/1` per reporting node, matches `TRIARCH-PRED/1` replies by request ID and stores every result. The board reports `MODEL_UNAVAILABLE` until a model for these six metrics is approved. The REsq-mesh reference models were verified and found incompatible. See [Connectivity](CONNECTIVITY.md), the [sensor contract](SENSOR_CONTRACT.md) and the [reference model review](../firmware/nxp-connectivity/model/REFERENCE_MODELS.md).
