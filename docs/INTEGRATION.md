# REsq-mesh integration and branch review

Review date: **December 5, 2026**. Product: **REsq-mesh**, in repository **TRIARCH**. Health and connectivity are primary; energy evidence is secondary.

## Release decision

Use the existing integrated gateway and Command console as the default runtime: `./scripts/start.sh`, port 8000. It already combines signed ESP packet ingestion, incident lifecycle and reports, resource context, integrity, continuity, and energy evidence. Its home page is now branded REsq-mesh, with City Command and Emergency Response leading navigation.

Retain the complete new `resq-mesh/` MQTT package as a separately runnable transport lab on ports 8200/8300. Its code, tests and signing vector are valuable, but its FRDM safety-controller and MQ3/servo assumptions contradict the connected boards. Its wire protocol is not the existing REST protocol. Merely importing or merging both packages would not create a working hardware bridge. No such bridge is claimed in this release.

## Branch coverage

`git merge-base --is-ancestor` confirmed every local and fetched origin branch tip present during the initial review was included in `4fb9f1a`. A later fetch exposed `feature/sarvam-multilingual`, which was reviewed as a separate, focused feature and merged with one README conflict resolved in favour of the REsq-mesh story. No branch was deleted and no history was force-pushed.

| Branch / contribution | Reviewed tip | Included work |
|---|---|---|
| `qa/demo-rehearsal` | `6ec9ebf` | Original software checkpoint; no additional commits |
| `codex/triarch-software` | `93d8126` | Initial plan and team split |
| `codex/incident-report-api` | `cce873b` | Incident archive/export API |
| `cursor/incident-report-ui` | `cd8ccac` | History and report download |
| `codex/uno-q-nxp-bringup` | `d58a070` | UNO Q packaging and NXP heartbeat bench |
| `codex/esp32-bench` | `ea01f97` | Signed ESP32 USB ingestion bench |
| `claude/continuity` | `096f051` | Heartbeat status and measured fan comparison |
| `codex/hospital-operations` | `d83f8de` | Six-feature connectivity and TFT demo plan |
| `origin/hydrogen/energy` | `1bdb334` | Validated DC interval/coverage calculations |
| `origin/hydrogen/console` | `03c40c7` | Accessible console, continuity, energy evidence |
| `claude/nxp-connectivity` | `bd438df` | NXP parser and disabled int8 model interface |
| `claude/triarch-command` | `d1c4458` | City console, resources API, module views |
| local main before review | `d23c801` | Prior merges, presenter guide and lighter map bundle |
| `integration/demo-ready`, `codex/unoq-gateway` | `dd17d9e` | NXP build/equal-window fixes and actual SRAM check |
| `claude/resq-mesh` | `4fb9f1a` | All 45 MQTT lab files, tests and prompts |
| `feature/sarvam-multilingual` | `02284e5` | Optional Sarvam voice input, staff replies, translated reports and offline phrases |
| origin/main before review | `498453c` | Published PR #2 baseline, an ancestor of all integrated work |

The local Hydrogen branches were behind their remote counterparts. The newer remote tips above are included; stale local pointers were not treated as newer code.

## Semantic conflicts resolved

| Conflict | Decision and reason |
|---|---|
| Hostel/room-only story vs emergency network | REsq-mesh emergency coordination leads. A building/Room A supplies observations; city resources provide response context. The room UI remains a focused alternative. |
| Three competing default interfaces | Root gateway + Command is the default. Classic room UI is `?classic=1`; compact browser view is `/kiosk`. MQTT lab has independent ports/stores. |
| NXP safety reflex vs connectivity model | Preserve the owner's requested NXP six-feature connectivity role and verified SDK code. Do not rewire sensors to NXP. |
| MQ3 and two servos vs actual kit | Actual gas modules are MQ135 and MQ7. MQ3 remains only a labelled historical simulator fixture. Servo/door automation is not required or implemented. |
| RFID/GPS ownership | RC522 stays on A; NEO-6 stays on B. MQTT lab labels do not override these assignments. |
| REST signature vs MQTT signature | Both protocols remain explicit. No automatic reinterpretation, shared replay counter or unsigned-to-signed adapter is added. |
| Real vs example quantities | Device mode stays empty until valid inputs arrive. Lab jitter is removed; fixed scenarios are labelled. Unknown occupancy is not zero. No calibrated ppm, lux or decibels are inferred from raw values. |
| Claimed physical actions / medical dispatch | Lab briefs describe simulated assignments and unverified feedback. They no longer assert that building power is already cut. No real dispatch occurs. |
| Competing port 8000 / shared data assumptions | Integrated app uses 8000; lab uses 8200 and 8300 with `~/.resq-lab`. Both default to loopback. |
| Offline map helper | Main console keeps its bundled street layer. Lab helper requires an explicit source that allows offline download and rejects standard OSM raster hosts. [OSMF policy](https://operations.osmfoundation.org/policies/tiles/) prohibits offline prefetch there. |
| Hardware instructions in old team prompts | Rewritten around the actual ESP assignments, NXP connectivity task, and evidence-based deployment. Unverified UART pins, MQ3 substitutions and actuator claims are removed. |
| Multilingual response layer | Sarvam voice, translation and TTS are optional and explicit-action only. Emergency state, telemetry, keys, numeric vitals and ledger evidence remain local; cached fixed phrases keep the demo usable without internet. |

## Correctness fixes made during review

- Moved RFID field filtering before SQLite logging; raw UID/name extras no longer enter that lab event log.
- Removed FRDM's permanent-online exception; all lab node observations expire.
- Reject malformed environment frames before they can corrupt `/api/state` or the dashboard.
- Validate SOS types, ranges, finite coordinates and ID/counter consistency before HMAC canonicalization. Reject non-ASCII signature input without crashing. Keep the known firmware signing vector unchanged.
- Do not mark a presenter-guide step complete when its gateway action fails.
- Removed random jitter from MQTT fixtures and added a repeatability regression.
- Made broker integration tests isolate host settings, wait for broker readiness, capture startup logs and clean up processes even when setup fails.
- Added the multilingual response feature with language/audio validation, local offline phrase manifests and tests; its external API path remains opt-in and bounded.

## Physical responsibilities and evidence

| Board | Actual assignment | Verified vs pending |
|---|---|---|
| ESP32 A | OLED, RC522, DHT11, flame, MQ135, LDR, red LED | Signed USB bench exists. Final connected sensor configuration and full Wi-Fi stream still require validation. |
| ESP32 B | NEO-6 GPS, sound, ultrasonic, IR obstacle, PIR, MQ7, relay, ACS712, 12 V / reported 0.8 A fan | Sensor/interface checks, MQ7 heater cycle, ACS712 range and startup current remain pending. |
| UNO Q Linux | Gateway, storage, validation, coordination, network windows | Earlier `d83f8de` software was deployed and its live dashboard checked. This new main release is not automatically deployed. |
| UNO Q STM32 | Planned SPI TFT view through a verified Linux/MCU interface | Browser layouts exist; actual controller identification, wiring and driver remain pending. |
| NXP FRDM-MCXN236 | RSSI/PDR/RTT/jitter/loss-burst/availability request vector and result | Physical SRAM heartbeat/request/reply passed. Disabled-model stub only; direct UNO Q serial host, acquisition statistics, training and validation remain pending. |

No sensor is removed by this merge. Inventory extras remain recorded in `docs/wiring/`. These are ownership assignments, not a declaration that every electrical connection has been verified. Do not implement old FRDM-to-ESP UART suggestions from the MQTT simulator document.

## Runtime map

```mermaid
flowchart LR
  A[ESP32 A] -. signed measurements .-> Q[UNO Q / laptop integrated gateway]
  B[ESP32 B] -. signed measurements .-> Q
  Q --> DB[(SQLite + incident evidence)]
  DB --> C[REsq-mesh Command]
  C --> R[SOS review / acknowledgement / resolution / report]
  Q -. feature vectors; host integration pending .-> N[NXP connectivity processor]
  N -. result + heartbeat .-> Q
  Q -. driver pending .-> T[SPI TFT]
  S[Labelled drill] --> D[(Separate drill database)]
  D --> C
  subgraph Lab[Independent MQTT transport lab]
    X[Fixed simulator] --> M[Local broker]
    M --> G[Lab gateway 8200]
    M --> L[Lab city console 8300]
    L --> M
  end
```

Dashed edges are incomplete physical integrations, not established live connections. The MQTT lab has no implicit edge into the signed integrated gateway.

## Checks and limits

Final check results are recorded below before publication. The test environments use disposable data and local fixtures, not real patients or emergency services.

- Integrated Python/API suite: **121 passed, 1 skipped**; the skip is the untrained-model golden vectors.
- Sarvam multilingual focused suite: **10 passed** after installing the declared `python-multipart` dependency.
- Frontend state suite: **5 passed**; lint and production build passed.
- NXP C core: **209 passed**, with AddressSanitizer and UndefinedBehaviorSanitizer. Board source is unchanged from the previously measured SRAM build.
- MQTT suite: **45 passed**, including the real local-broker workflow and new merge regressions.
- Browser smoke: default REsq-mesh branding, City Command and BreatheNet navigation passed. Device mode correctly displayed nodes 0/2, NXP unavailable, missing sensor values as dashes and no invented trend samples. Resource listings retained their unverified/simulated provenance. The BreatheNet desktop layout was visually inspected.

Remaining limitations: MQTT replay state and reservations are not durable across process restarts; its quiet-gap policy can reject a legitimate long-outage retry; MQTT lab telemetry/acks are not authenticated; the optional LLM output is not schema-validated; one broker/access point is not a citywide radio mesh; resource capacity and dispatch are simulated. These are tracked adoption blockers, not hidden by a successful Git merge.

Next: deploy the new default console to UNO Q, implement one NXP serial owner, collect actual ESP/network data, validate the direct board link, then train/evaluate the connectivity model and finish TFT wiring/driver. Any MQTT adoption needs a separately tested adapter and durable recovery.
