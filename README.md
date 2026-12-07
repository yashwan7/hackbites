<div align="center">

# TRIARCH · REsq Mesh

### When networks fail, response must continue.

**An offline-first emergency coordination platform combining environmental intelligence, resilient connectivity, verifiable AI-assisted triage, and tamper-evident incident response.**

[![Python](https://img.shields.io/badge/Python-3.11%2B-3776AB?logo=python&logoColor=white)](https://www.python.org/)
[![FastAPI](https://img.shields.io/badge/Backend-FastAPI-009688?logo=fastapi&logoColor=white)](backend/)
[![React](https://img.shields.io/badge/Frontend-React%2019%20%2B%20Vite%208-61DAFB?logo=react&logoColor=black)](dashboard/)
[![Edge](https://img.shields.io/badge/Edge-ESP32%20%2B%20NXP%20MCXN236-F59E0B)](firmware/)
[![Offline](https://img.shields.io/badge/Core-Offline--first-18794E)](#offline-first-design)
[![Security](https://img.shields.io/badge/Integrity-HMAC--SHA256%20%2B%20Ledger-6C4CC4)](#security--verifiability)
[![License](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

**[Project Repository](https://github.com/yashwan7/TRIARCH)** · **[REsq Mesh Research Modules](https://github.com/yashwan7/REsq-mesh)** · **[Hosted Dashboard](https://dashboard-pi-indol-76.vercel.app)**

**Team Izanagi · 2026**

*Observe. Verify. Coordinate. Respond.*

</div>

---
Website link : https://hackbites-triarch.vercel.app


> **One project, one mission.** TRIARCH is the integrated product and primary repository; REsq Mesh is the emergency-response platform and research lineage. **BreatheNet** supplies environmental intelligence, **Nirantara** represents connectivity analytics, **Laya** is a transparent decision layer, and **Carbon Mesh** supplies energy evidence. These are cooperating modules—not competing products.

## Why TRIARCH exists

When internet access fails during a disaster, hospitals, shelters and emergency teams can lose central visibility even if devices in the building still operate. Sensor readings may become isolated, alerts may be duplicated, and it may be unclear whether a shared record has been modified. An AI response is useful only if the team can identify its source, see the evidence behind it and retain control over the final decision.

TRIARCH addresses this with a **local-first command center** that ingests authenticated observations, preserves an auditable incident timeline and guides responders through an explicit acknowledgement-to-resolution workflow. The local system remains usable without a cloud connection. Optional AI, speech and external services augment rather than gate the core response path.

### At a glance

| Pillar | What TRIARCH delivers |
| --- | --- |
| **Health & safety** | BreatheNet environmental context, SOS workflow, room safety views, patient/triage research modules and resource coordination UI |
| **Connectivity** | Six network-quality metrics per edge node, NXP Cortex-M33 request/reply protocol, local continuity and failover research |
| **Trust** | HMAC-SHA256 signed ingestion, replay rejection, SQLite event history, append-only hash-chain verification and incident evidence export |
| **AI & decision support** | Transparent rule-driven operations, optional local Ollama model, provenance-labelled clinical research outputs, optional Indic-language services |
| **Sustainability** | ACS712 fan-power measurement contract, coverage-aware watt-hour integration and evidence-based baseline/comparison reporting |
| **Deployment** | A single integrated FastAPI gateway and React Command console; independent MQTT lab for transport experiments |

## System architecture

```mermaid
flowchart TB
  subgraph EDGE["Physical edge and bedside"]
    A["ESP32 A · room intelligence<br/>MQ135 · DHT11 · flame · LDR · RC522 · OLED"]
    B["ESP32 B · response and energy<br/>GPS · sound · IR · ultrasonic · PIR · ACS712 · fan/relay"]
    N["NXP FRDM-MCXN236<br/>heartbeat · six-feature connectivity protocol"]
  end
  subgraph CORE["UNO Q Linux or local computer · FastAPI :8000"]
    ING["Signed packet ingestion<br/>HMAC verification · sequence validation"]
    LINK["Link metrics and NXP serial host"]
    OPS["BreatheNet · SOS lifecycle<br/>resources · energy · continuity"]
    AI["Decision support<br/>rules · optional local LLM"]
    DB[("SQLite v3<br/>hash-chained evidence")]
  end
  subgraph UI["Operator experience"]
    CMD["City Command · / "]
    DEMO["Isolated deterministic drills<br/>/?mode=demo"]
    ROOM["Room console · /?classic=1"]
    K["Compact web kiosk · /kiosk"]
  end
  A -. "Signed Wi-Fi/REST integration" .-> ING
  B -. "Signed Wi-Fi/REST integration" .-> ING
  N -. "VCOM/USB integration" .-> LINK
  ING --> OPS
  LINK --> OPS
  OPS <--> AI
  OPS --> DB
  DB --> CMD
  DB --> DEMO
  DB --> ROOM
  DB --> K
```

**Integration boundary:** The above depicts the intended unified runtime. Physical paths shown as dashed are not claimed as end-to-end validated. The ESP32 USB signing bench and NXP physical parser/heartbeat bench have been validated separately. Device mode does not replace missing measurements with invented values.

## The response loop

```mermaid
flowchart LR
  OBS["Observe"] --> SOS["Raise SOS"]
  SOS --> REVIEW["Review resources and evidence"]
  REVIEW --> ACK["Acknowledge"]
  ACK --> CHECK["Check room and conditions"]
  CHECK --> SAFE{"Safe to resolve?"}
  SAFE -->|No| ACK
  SAFE -->|Yes, verified| CLOSE["Resolve"]
  CLOSE --> EXPORT["Export signed-event evidence"]
```

A local alert is **not** an external emergency-services dispatch. Hospital capacity, blood-bank inventory and ambulance assignment remain demonstration or operator-supplied data until connected to a verified external source.

## Product modules

### 1. BreatheNet · environmental intelligence

ESP32 A provides the planned room-observation stack: temperature and humidity (DHT11), MQ135 air-quality indication, flame signal, ambient-light indicator, RFID context, OLED and status LED. ESP32 B owns GPS, sound, proximity/motion sensing, fan-current evidence and relay interface. The Command console relates sensor observations to room conditions and SOS events.

Raw analog signals are **not** described as calibrated ppm, lux or dB without the required calibration. RFID taps indicate a recorded interaction—not a complete occupancy count.

### 2. Nirantara · resilient connectivity

The gateway computes six defined metrics from accepted packets and timing windows:

| Metric | Interpretation |
| --- | --- |
| `rssi_dbm` | Mean node-reported received signal strength |
| `pdr` | Packet-delivery ratio, from attempt counters or known send period |
| `rtt_ms` | Mean round-trip time for accepted observations |
| `jitter_ms` | Mean consecutive RTT difference |
| `max_loss_burst` | Largest reported failure streak or inferred receipt gap |
| `availability` | Fraction of the observation window with fresh node data |

The NXP FRDM-MCXN236 uses a 115200 8N1 serial protocol with `TRIARCH-LINK/1` requests, `TRIARCH-PRED/1` responses and one-second `TRIARCH-NXP/1` heartbeats. Hardware SRAM heartbeat, parser and request/reply tests are documented. The TRIARCH integration currently identifies unavailable trained inference as `MODEL_UNAVAILABLE`; it does not fabricate `HEALTHY`, `DEGRADING` or `CRITICAL` model predictions.

The separate REsq Mesh research implementation includes an INT8 link-state classifier and a dual-port failover simulator. Its reported **10.303 ms physical-board inference** and **97.6417% host INT8 test accuracy** belong to that earlier model/firmware build, not to the current TRIARCH six-feature model stub. See [the research repository](https://github.com/yashwan7/REsq-mesh) and [NXP integration evidence](docs/nxp-connectivity/INTEGRATION_REVIEW.md). Actual second-radio routing and autonomous hardware failover are not represented as production-complete in TRIARCH.

### 3. Response · emergency lifecycle

The integrated hub supports local incident creation, acknowledgement, room checks, resolution and report export. Each incident has an identifiable timeline and evidence record. Reports are exported as `triarch-incident-{id}.json` with a versioned `v1` format and ledger-verification information. Device-mode observations are kept distinct from deterministic drills.

### 4. Laya & local AI · explainable decision support

TRIARCH emphasizes **source-visible decisions**. The integrated operations layer remains usable through deterministic rules without Ollama or a cloud API. Research components from REsq Mesh cover delay-aware triage, JSON-constrained LLM output, source labels such as `nirantara:<model>` and `kshitij:clinical_heuristic_engine`, offline merge/conflict detection, EOG gesture processing and local report generation. These are documented as **research components**, not evidence that every legacy API and model is deployed in TRIARCH's default gateway.

The historical triage priority formula is:

```text
priority_score = (severity × time_sensitivity) / time_to_help
```

This is a transparent experimental scoring rule, **not** a validated clinical triage standard. Any treatment suggestion, medication warning or resource assignment requires qualified human review. No benchmark can establish zero hallucinations in unrestricted clinical use; an eight-case test cannot prove universal safety.

### 5. Sarvam · optional Indic-language accessibility

The opt-in multilingual layer supports English, Kannada, Hindi, Tamil and Telugu patient/staff communication and translated printable incident reports. Cached fixed audio phrases and the local SOS/ledger workflow remain available without Sarvam. External speech and translation calls require connectivity, operator consent and appropriate data handling; deploying in India does not by itself establish healthcare or data-protection compliance.

### 6. Carbon Mesh · measured energy evidence

The energy pipeline distinguishes an actuator **command** from confirmed current feedback. When valid voltage/current samples exist, it integrates power over covered time intervals, reports watt-hours and the completeness of a measurement period, and compares properly bounded baseline and intervention runs. No savings or emissions reduction is asserted from nominal fan ratings or unmeasured periods. See [Energy Method](docs/ENERGY_EVIDENCE.md).

### 7. EOG, security and offline-merge research

The REsq Mesh research modules include a Butterworth-filtered eye-signal gesture pipeline, authenticated case capsules, delta encoding, duplicate/conflict reconciliation, incident summaries and a CDC/PHI-masking prototype. These are useful optional building blocks, while the **TRIARCH signed REST gateway and SQLite ledger are the authoritative integrated data path**. The MQTT transport lab has its own schema and does not silently share replay counters or packet formats.

## Offline-first design

**Works locally without cloud:** FastAPI gateway, signed packet verification, local incident lifecycle, existing records, SQLite ledger, deterministic simulation, local web console and cached fixed-language phrases.

**Optional services:** Ollama local-model inference when installed and started; Sarvam translation/speech over internet when explicitly enabled; hosted web deployment and external storage. A WAN-outage drill only changes the simulated state—it is not proof of a tested physical WAN failover.

## Security & verifiability

1. **Authentication and integrity:** HMAC-SHA256 signs canonical device payloads. The gateway validates timestamps and increasing sequence numbers, rejects replayed frames and detects altered signatures.
2. **Tamper evidence:** the incident/event ledger uses an append-only SHA-256 hash chain to detect subsequent record modification. A hash chain alone does not prevent an authorized database owner from rewriting history; independent anchoring would strengthen this guarantee.
3. **Traceable reports:** exported incidents include chronological records and verification outputs; validation is reproducible from the data and matching secret/key context.
4. **Origin transparency:** AI/rule outputs identify their generating layer where supported. Provenance is not, on its own, proof of clinical correctness.
5. **Separation of modes:** device mode shows unavailable hardware fields as unavailable; demo mode uses separate databases and clearly labelled synthetic fixtures.
6. **Privacy by design:** sensor IDs, protected clinical details and API secrets should remain outside telemetry and public demonstrations. Optional cloud providers require explicit configuration and review.

## Hardware responsibility matrix

| Component | Role | Evidence and deployment scope |
| --- | --- | --- |
| **ESP32 A** | MQ135, DHT11, flame, LDR, RC522, OLED, indicator LED | Signed USB ingestion and duplicate rejection verified on a physical ESP32; full sensor/Wi-Fi path requires separate electrical validation |
| **ESP32 B** | GPS, sound, ultrasonic, IR obstacle, PIR, relay, ACS712, model fan | Interface and measurement contracts documented; end-to-end electrical, heater and current validation not independently established |
| **Arduino UNO Q** | Local Linux FastAPI gateway, database and command console | Earlier gateway deployment checked; repository updates must be deliberately deployed to the device |
| **NXP FRDM-MCXN236** | Heartbeat, six-feature connectivity request parsing and model interface | Physical SRAM heartbeat/request/reply passed; production trained six-feature model not demonstrated in the integrated branch |
| **2.8-inch SPI TFT** | Future local MCU-facing screen | Compact browser kiosk exists; physical SPI2 driver integration not evidenced |
| **Optional radio mesh** | ESP-NOW/LoRa experimental transport | Independent firmware/research path, not asserted as a validated production failover |

**Electrical rules:** verify each sensor module's supply and output voltage, share grounds only as appropriate, use level shifting when needed, do not power the 12 V fan from GPIO, and validate relay/fan current before enabling physical actuation. An MQ7 is not an MQ3 substitute.

## Verified engineering evidence

The following figures are recorded in the TRIARCH integration review dated **December 5, 2026**; they describe that checkout, not a new test performed by this README:

| Check | Recorded result |
| --- | --- |
| Integrated Python / API suite | **121 passed, 1 skipped** |
| Focused multilingual suite | **10 passed** |
| Frontend state suite | **5 passed**, plus successful lint and production build |
| NXP host-side C core | **209 passed** under ASan and UBSan |
| ESP32 signed USB test | Real ESP32-D0WD-V3; accepted signatures, rejected duplicates, verified temporary ledger |
| NXP physical bench | SRAM heartbeat, firmware parser and request/reply tested; disabled-model fixture correctly reported unavailable |
| MQTT lab | **45 passed** according to integration review |

Source material: [Integration Review](docs/INTEGRATION.md), [ESP32 Bench](docs/ESP32_BENCH.md), [NXP Review](docs/nxp-connectivity/INTEGRATION_REVIEW.md). The legacy research model's host accuracy and physical latency are separate findings and should not be combined with these results.

## Quick start

**Requirements:** Python 3.11+, Node.js 22.12+, npm. The integrated application does not require a running MQTT broker or cloud credentials.

```bash
git clone https://github.com/yashwan7/TRIARCH.git
cd TRIARCH
./scripts/start.sh
```

| URL | Interface |
| --- | --- |
| `http://127.0.0.1:8000/` | Default device-mode City Command |
| `http://127.0.0.1:8000/?mode=demo` | Isolated, labelled emergency drill |
| `http://127.0.0.1:8000/?classic=1` | BreatheNet room console |
| `http://127.0.0.1:8000/kiosk` | Compact browser kiosk |
| `http://127.0.0.1:8000/docs` | FastAPI interactive API documentation |

The device dashboard is not a guarantee of remote access to the physical UNO Q. Configure its address and local connectivity according to [integration documentation](docs/INTEGRATION.md).

### Optional local language model

The original REsq Mesh model adapter is operated separately from the default integrated runtime. For a local research instance:

```bash
ollama pull llama3.2:3b
ollama serve
```

Model availability and API wiring depend on the service that is actually running. An installed model does not automatically activate every optional REsq Mesh endpoint inside TRIARCH.

### Optional multilingual provider

Copy `.env.example` to `.env` and review provider settings. Use only non-sensitive demonstration material without an approved clinical-data handling arrangement.

```dotenv
SARVAM_API_KEY=replace_with_your_key
SARVAM_ALLOW_CLINICAL_DATA=false
```

### Independent MQTT transport lab

The `resq-mesh/` subtree contains an isolated MQTT experiment with a Mosquitto broker, a lab gateway on `:8200`, a lab City Console on `:8300` and a fixed simulator. Its signatures and messages are **not** interchangeable with the integrated REST ingestion service. Follow [the lab's own README](resq-mesh/README.md).

## Core APIs

The integrated gateway exposes its full and current API contract through `/docs`. Major routes include:

| Purpose | Endpoint |
| --- | --- |
| Signed node ingestion | `POST /api/ingest`, `POST /api/ingest/batch` |
| Read aggregated local station state | `GET /api/station` |
| Acknowledge incident | `POST /api/response/incidents/{id}/acknowledge` |
| Resolve after verification | `POST /api/response/incidents/{id}/resolve` |
| Download incident report | `GET /api/response/incidents/{id}/report` |
| Link diagnostics | `GET /api/connectivity` |
| Heartbeat/continuity | `GET /api/continuity` |

The earlier standalone REsq Mesh research repository additionally documents `/api/triage`, `/api/capsule`, `/api/failover/*`, `/api/tinyml/*`, `/api/eog/*`, `/api/cdc/*` and `/api/decision-layer/*`. Their presence in research code should not be assumed to mean each has the same request/response contract in the integrated deployment.

## Tests and reproducibility

```bash
# Integrated Python and API tests
.venv/bin/python -m pip install -r backend/requirements-test.txt
PYTHONPATH=. .venv/bin/python -m pytest --import-mode=importlib -q backend/merge_engine/test_merge_engine.py tests

# Frontend quality checks
npm --prefix dashboard run lint
npm --prefix dashboard run build
node --test dashboard/tests/consoleState.test.mjs

# NXP C host tests with sanitizers
make -C tests/nxp-connectivity test

# Optional independent MQTT transport lab
PYTHONPATH=resq-mesh .venv/bin/python -m pytest --import-mode=importlib -q resq-mesh/tests
```

The simulated environment is deterministic and separate from hardware evidence. To evaluate physical integration, capture dated serial logs, actual wiring/power details, network conditions and model hashes; do not substitute simulator output for measurements.

## Repository map

```text
TRIARCH/
├── api/                    # Vercel API entry point
├── backend/
│   ├── merge_engine/       # FastAPI / care and decision modules
│   ├── triarch_hub/        # response, BreatheNet, link metrics, ledger, energy
│   └── cdc/                # optional change-data-capture
├── core/failover/          # fault and failover experiments
├── dashboard/              # React Command, room and kiosk views
├── docs/                   # integration, protocols, wiring, demos, testing
├── firmware/               # ESP32 signed bench + NXP heartbeat/connectivity
├── ml/network_anomaly/     # experimental network anomaly models
├── resq-mesh/              # isolated MQTT transport and simulator lab
├── scripts/                # startup, device packaging and helpers
├── security/capsule/       # HMAC and delta-capsule utilities
├── sensors/eog_dsp/        # optional EOG research/simulator
└── tests/                  # API, connectivity, energy and firmware host tests
```

## 90-second demonstration

Open `/?mode=demo`, use the built-in **Guide**, and walk through the deterministic drill: normal nodes → smoke alert and SOS → authenticated packet verification → response queue → NXP unavailable-model response → WAN-outage simulation → fan command and current feedback → acknowledgement → room recheck → resolution → JSON evidence export. Use **device mode** for genuine board observations, and explicitly distinguish a simulated WAN flag from a physical connectivity test.

## Documentation and evidence

[Integration Review](docs/INTEGRATION.md) · [Architecture](docs/ARCHITECTURE.md) · [Wiring R0.4](docs/wiring/README.md) · [Connectivity](docs/CONNECTIVITY.md) · [Sensor Contract](docs/SENSOR_CONTRACT.md) · [90-second Demo](docs/DEMO_90S.md) · [NXP Evidence](docs/nxp-connectivity/INTEGRATION_REVIEW.md) · [ESP32 Bench](docs/ESP32_BENCH.md) · [Energy Evidence](docs/ENERGY_EVIDENCE.md) · [Team Handoff](docs/HANDOFF.md)

## Research and deployment boundaries

TRIARCH is a **research and hackathon prototype**, not a certified medical device, clinical decision system or emergency-services dispatch platform. The integrated command software, testing harnesses and physical benches are real engineering work. The complete physical two-node deployment, trained six-feature NXP classifier, autonomous second-radio failover, TFT hardware path and validated clinical decision-making must be independently evidenced before being claimed as operational. No live patient information or unapproved treatment recommendation should be used for demonstrations.

## Contributing

Fork the repository, use a feature branch, keep credentials and local datasets out of version control, run the applicable suites and link test or hardware evidence in pull requests. Keep device and simulator behaviours distinguishable. Review [team handoff](docs/HANDOFF.md) and the relevant electrical/wiring guide before a hardware change.

## License

MIT License — see [LICENSE](LICENSE). Third-party dependencies and model weights retain their own licenses. In particular, Llama 3.2 is under its own community license, not MIT.

---

<div align="center">

### TRIARCH · Team Izanagi

**The network may fail. The evidence and response workflow remain local.**

*Built for trustworthy, offline-first emergency coordination.*

</div>
