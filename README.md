# REsq-mesh · TRIARCH

**An offline-first local emergency-response and connectivity platform connecting building observations, signed SOS records, and a city response console.**

**Health** and **Connectivity** are the primary themes. **BreatheNet** supplies room environmental context, **Connectivity** monitors ESP-to-gateway link health and NXP FRDM-MCXN236 inference, **Response** manages the local incident lifecycle with hash-chained evidence, and **Carbon / Energy** tracks measured model-fan energy as a secondary feature. **TRIARCH** is the repository and integration name.

---

## Table of Contents

1. [Project Details & Workflow](#project-details--workflow)
2. [System Architecture Flowchart](#system-architecture-flowchart)
3. [Incident & Response Workflow Flowchart](#incident--response-workflow-flowchart)
4. [Tech Stack](#tech-stack)
5. [Hardware Responsibilities & Electrical Boundaries](#hardware-responsibilities--electrical-boundaries)
6. [Repository Structure](#repository-structure)
7. [Quick Start](#quick-start)
8. [Optional Multilingual Layer & Independent MQTT Lab](#optional-multilingual-layer--independent-mqtt-lab)
9. [Verification & Checks](#verification--checks)
10. [Documentation Index](#documentation-index)

---

## Project Details & Workflow

The core operational loop is:

> **Observe → Raise SOS → Review Nearby Resources → Acknowledge → Check the Room → Resolve → Export Evidence**

- **Device Mode (Default):** Opens **City Command** (`/?mode=demo` opens isolated drills). Missing measurements stay explicitly unavailable (`—`), rather than fabricating values.
- **Tamper-Evident Local Storage:** Node uploads use `HMAC-SHA256` signatures, Unix timestamps, and monotonic sequence numbers (`POST /api/ingest`, `/api/ingest/batch`), stored in SQLite (schema v3) with an append-only hash chain.
- **Evidence Export:** Resolved incidents export as schema `v1` JSON (`triarch-incident-{id}.json`) containing chronological timeline entries and signature/ledger verification.
- **Scope Boundary:** Resource availability and vehicle dispatch are demonstrations unless a verified source is explicitly connected; an SOS does not contact external emergency services.

---

## System Architecture Flowchart

```mermaid
flowchart LR
  subgraph Edge["Edge Hardware (Planned & Bench Nodes)"]
    A["ESP32 A<br/>MQ135, DHT11, Flame, LDR, RC522, OLED, LED"]
    B["ESP32 B<br/>Sound, PIR, IR, Ultrasonic, GPS, MQ7 (Hold), ACS712 + 12V Fan"]
    N["NXP FRDM-MCXN236<br/>1 Hz Heartbeat + 6-Feature Connectivity Inference"]
  end

  subgraph Gateway["Arduino UNO Q Linux / Local Host (:8000)"]
    API["FastAPI + WebSocket Server"]
    VAL["HMAC-SHA256 & Sequence Validator"]
    ENG["BreatheNet · Response · Care/Triage · LinkHealth · Carbon · Copilot"]
    NXP["NXP Serial Host (115200 8N1)"]
    DB[("SQLite v3 + Hash-Chained Ledger")]
    SAR["Optional Sarvam AI Layer (Opt-in)"]
  end

  subgraph Consoles["Browser & Display Consoles"]
    CMD["REsq-mesh Command (/)<br/>Triage · Patients · Golden Hour · Radar · Blood · Pharmacy · Reports"]
    SIM["Isolated Simulation (/?mode=demo)"]
    CLS["Room Console (/?classic=1)"]
    KSK["Compact View (/kiosk) · SPI2 TFT (Pending)"]
  end

  subgraph Lab["Independent MQTT Transport Lab (resq-mesh/)"]
    MSIM["Fixed Simulator"] --> BROK["Local Mosquitto (:1883)"]
    BROK --> LGW["Lab Gateway (:8200)"]
    BROK --> LCT["Lab City Console (:8300)"]
    LCT --> BROK
  end

  A -. "Signed REST (2.4 GHz LAN)" .-> API
  B -. "Signed REST (2.4 GHz LAN)" .-> API
  N -. "USB VCOM (Pending Direct Host)" .-> NXP
  NXP --> API
  API --> VAL --> ENG --> DB
  API <--> SAR
  DB --> CMD
  DB --> SIM
  DB --> CLS
  DB --> KSK
```

> *Solid edges represent active software paths; dashed edges indicate pending physical hardware integrations tracked in [docs/INTEGRATION.md](docs/INTEGRATION.md).*

---

## Incident & Response Workflow Flowchart

```mermaid
flowchart TD
  OBS["1. Observe<br/>ESP32 A & B telemetry + NXP link status + /api/station"] --> TRIG{"2. Critical Observation<br/>or Manual SOS?"}
  TRIG -- "Normal" --> OBS
  TRIG -- "SOS Raised" --> REV["3. Review Nearby Resources<br/>Hospitals, Pharmacies, Blood Banks, Ambulances (City Command)"]
  REV --> ACK["4. Acknowledge Alert<br/>POST /api/response/incidents/{id}/acknowledge"]
  ACK --> CHK["5. Physical Room Check<br/>Verify hazards clear & noncritical room readings"]
  CHK --> RES{"6. Safe to Resolve?"}
  RES -- "Critical readings persist" --> ACK
  RES -- "Verified checked: true" --> CLOSE["7. Resolve Incident<br/>POST /api/response/incidents/{id}/resolve"]
  CLOSE --> EXP["8. Export Evidence<br/>GET /api/response/incidents/{id}/report (v1 JSON + Ledger Check)"]
```

---

## Tech Stack

| Layer | Technologies & Tools |
| --- | --- |
| **Backend & API** | Python 3.11+, FastAPI, Uvicorn, Pydantic, WebSockets, SQLite (Schema v3), `httpx`, `python-dotenv`, `python-multipart` |
| **Frontend & UI** | React 19, Vite 8, Tailwind CSS v4, Leaflet (`leaflet`), Lucide Icons (`lucide-react`), `oxlint`, Node.js 22.12+ |
| **Embedded (NXP)** | C, NXP MCUXpresso SDK (`MCXN236`, Arm Cortex-M33), `LPUART4` (`115200 8N1`), SRAM/Flash linker scripts (`sram.ld`, `flash.ld`), `scripts/nxp_bringup.sh`, int8 inference stub |
| **Embedded (ESP32)** | ESP-WROOM-32, Arduino / Serial bench, `HMAC-SHA256` packet signing (`POST /api/ingest`) |
| **ML, AI & Voice** | `numpy`, `ai-edge-litert` (TinyML / TFLite), optional Sarvam AI (`SARVAM_API_KEY`) + cached offline `.wav` phrases (EN/HI/KN/TA/TE), optional Ollama (`resq-mesh/`) |
| **Observability & Deploy** | OpenTelemetry (`opentelemetry-api`, `sdk`, `otlp-proto-http`, FastAPI/HTTPX/SQLite3 instrumentation), Arduino UNO Q ARM64 bundle (`scripts/gateway-bundle.sh`), Vercel (`api/index.py`, `vercel.json`) |
| **MQTT Lab (`resq-mesh/`)** | Eclipse Mosquitto, `paho-mqtt`, Chart.js, Leaflet offline tile cacher |
| **Testing** | `pytest`, `pytest-asyncio`, `node --test`, C test suite with ASan & UBSan (`tests/nxp-connectivity`) |

---

## Hardware Responsibilities & Electrical Boundaries

Read **[the consolidated integration and branch review](docs/INTEGRATION.md)** and **[wiring review R0.4](docs/wiring/README.md)** before connecting or powering hardware:

| Board | Assigned Hardware | Current Status |
| --- | --- | --- |
| **ESP32 A** | OLED, RC522 RFID, DHT11, IR flame, MQ135, LDR, red indicator LED | Signed USB bench passed; connected multi-sensor Wi-Fi validation pending |
| **ESP32 B** | NEO-6 GPS, sound, ultrasonic, IR obstacle, PIR, MQ7 (held disconnected), relay, ACS712, 12 V / 0.8 A model fan | Electrical interface, MQ7 heater, and ACS712 startup current checks pending |
| **Arduino UNO Q** | Linux gateway, SQLite storage, node validation, network feature windows, planned SPI2 `KMRTM28028-SPI` TFT | Earlier `d83f8de` deployment checked; TFT wiring & driver pending |
| **NXP FRDM-MCXN236** | 1 Hz heartbeat (`TRIARCH-NXP/1`) and 6-feature connectivity inference (`TRIARCH-LINK/1` → `TRIARCH-PRED/1`) | Physical SRAM/Flash heartbeat, request/reply & self-test passed (disabled int8 stub); trained model pending |

- **Electrical Holds:** `MQ3` is not fitted (`MQ7` is not a substitute for `MQ3`). No servo is required for the current hardware milestone. RFID taps do not establish a reliable occupancy census.

---

## Repository Structure

```text
TRIARCH/
├── api/                     # Vercel serverless adapter (index.py)
├── backend/
│   ├── merge_engine/        # FastAPI entrypoint, decision layer, Sarvam & SLM engines
│   ├── triarch_hub/         # BreatheNet, continuity, nxp_host, linkhealth, ledger, incidents, lang
│   └── cdc/                 # Change-data-capture pipeline
├── core/failover/           # Failover engine, state machine & OLED bridge
├── dashboard/               # React 19 + Vite + Tailwind + Leaflet console & kiosk UI
├── docs/                    # Architecture, integration review, wiring R0.4, NXP & ESP32 guides
├── firmware/
│   ├── esp32_serial_bench/  # Signed ESP32 USB ingestion bench firmware
│   ├── nxp-heartbeat/       # FRDM-MCXN236 1 Hz SRAM heartbeat
│   └── nxp-connectivity/    # FRDM-MCXN236 connectivity parser & int8 model interface
├── ml/network_anomaly/      # Network anomaly training, normalization & TFLite model
├── resq-mesh/               # Standalone MQTT transport lab (ports 8200 / 8300)
├── scripts/                 # start.sh, gateway-bundle.sh, map & audio phrase tools
├── security/capsule/        # Signed delta capsule utilities
├── sensors/eog_dsp/         # Signal filtering & simulator utilities
└── tests/                   # Python API, connectivity, Sarvam, energy & NXP C test suites
```

---

## Quick Start

Install **Python 3.11+** and **Node.js 22.12+** (with `npm`). From the repository root:

```sh
./scripts/start.sh
```

| URL | Mode / Purpose |
| --- | --- |
| [http://127.0.0.1:8000/](http://127.0.0.1:8000/) | **REsq-mesh Command (Default Device Mode):** City Command, room observations, response history, integrity ledger, connectivity, and energy evidence. |
| [http://127.0.0.1:8000/?mode=demo](http://127.0.0.1:8000/?mode=demo) | **Isolated Simulation:** Labelled drills, simulated resources, separate drill SQLite DB, and built-in presenter guide. |
| [http://127.0.0.1:8000/?classic=1](http://127.0.0.1:8000/?classic=1) | **Classic Room Console:** Focused ward UI with accessibility and energy evidence views. |
| [http://127.0.0.1:8000/kiosk](http://127.0.0.1:8000/kiosk) | **Compact Browser View:** Small-screen layout (software view only while physical TFT remains pending). |

> The default gateway uses signed REST packets, SQLite, and bundled browser assets—**no MQTT broker is needed** for the integrated path. Pulling this repo does not automatically redeploy an already-flashed UNO Q over USB.

---

## Optional Multilingual Layer & Independent MQTT Lab

### Multilingual Response Layer (Sarvam AI)

Supports patient voice input, staff replies with speech synthesis, and translated printable incident reports in **English, Kannada, Hindi, Tamil, and Telugu**. Core SOS, acknowledgement, resolution, ledger chaining, and cached fixed phrases continue working locally when Sarvam is unavailable.

Enable only with an explicit `.env` opt-in using fictional, non-clinical demo text:

```dotenv
SARVAM_API_KEY=your_sarvam_key_here
SARVAM_ALLOW_CLINICAL_DATA=true
```

### Independent MQTT Transport Lab (`resq-mesh/`)

Retained in **[resq-mesh/](resq-mesh/README.md)** on separate ports (`8200` / `8300`) with its own SQLite databases and simulator (`python -m resq.sim`). Its MQTT/HMAC format and historical simulator fixtures are **not interchangeable** with the integrated REST gateway.

---

## Verification & Checks

```sh
# 1. Install test dependencies & run integrated Python/API tests
.venv/bin/python -m pip install -r backend/requirements-test.txt
PYTHONPATH=. .venv/bin/python -m pytest --import-mode=importlib -q backend/merge_engine/test_merge_engine.py tests

# 2. Frontend lint, production build & state tests
npm --prefix dashboard run lint
npm --prefix dashboard run build
node --test dashboard/tests/consoleState.test.mjs

# 3. NXP connectivity C suite (ASan + UBSan)
make -C tests/nxp-connectivity test

# 4. Optional standalone MQTT lab suite (requires mosquitto on PATH)
PYTHONPATH=resq-mesh .venv/bin/python -m pytest --import-mode=importlib -q resq-mesh/tests
```

---

## Documentation Index

[Consolidated Integration Review](docs/INTEGRATION.md) · [Architecture](docs/ARCHITECTURE.md) · [Wiring Review R0.4](docs/wiring/README.md) · [Connectivity & NXP](docs/CONNECTIVITY.md) · [Sensor Contract](docs/SENSOR_CONTRACT.md) · [90-Second Demo](docs/DEMO_90S.md) · [Team Handoff](docs/HANDOFF.md) · [NXP Evidence](docs/nxp-connectivity/INTEGRATION_REVIEW.md) · [ESP32 Bench Evidence](docs/ESP32_BENCH.md) · [Energy Method](docs/ENERGY_EVIDENCE.md)
