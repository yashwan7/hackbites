# TRIARCH demo and connectivity plan

> Release context: REsq-mesh emergency coordination is the main product. Read [INTEGRATION.md](INTEGRATION.md) for current ownership, branch inclusion and runtime boundaries. Older scenario-specific text below is supporting history.

## One sentence

TRIARCH shows ward staff whether Room A's sensors and local network are reporting, raises a local response record, and makes each step visible on the UNO Q display and web dashboard.

## Five-minute demonstration

| Time | Demonstration | Evidence on screen |
|---|---|---|
| 0:00–0:45 | Start at Ward overview. Point out ESP32 A, ESP32 B and NXP/UNO Q status. Open the sensor detail view. | Actual value, unit, source, last-seen time and fresh/stale/unavailable state. |
| 0:45–1:45 | Switch to the RF view. Show six metrics and the recent trend. Play a named link-degradation replay or run the same exercise on the local Wi-Fi. | Input metrics beside the model output, request ID, model version, timestamp and confidence/validity. Replay has a persistent Simulation label. |
| 1:45–2:40 | Interrupt a node's reporting in the controlled demo, then restore it. | Missed packet sequence, stale transition and recovery event. No claim that NXP measured Wi-Fi directly. |
| 2:40–4:00 | Raise a Room A SOS, acknowledge it and complete the explicit room-check step. | Local event timeline and downloadable report. No external dispatch. |
| 4:00–5:00 | Show the event and data pipeline on the website and return to the overview. | ESP packet received by UNO Q, NXP request/response, stored result and screen refresh. |

Device and replay data have different badges and separate histories. If a real sensor or link test is unavailable, the interface says so. A fixed replay is deterministic and labelled. Never present replay readings as measured hardware results.

## Board responsibilities

| Board | Responsibility | Link |
|---|---|---|
| ESP32 A | Report its assigned room sensors and Wi-Fi link observations. | Signed Wi-Fi packet to the UNO Q gateway. |
| ESP32 B | Report its assigned corridor, sound, GPS, MQ7 and fan-meter channels plus Wi-Fi link observations. | Signed Wi-Fi packet to the UNO Q gateway. |
| UNO Q Linux | Main coordinator. Validate and timestamp ESP packets, calculate link windows, keep local history, send inference requests, expose the API and web dashboard. | Wi-Fi from ESP nodes. USB virtual COM to the NXP through a powered USB hub. |
| UNO Q STM32 | Drive the 2.8-inch SPI touchscreen and display the small local UI. Receive only the view data it needs from Linux through Arduino Bridge or a verified shared interface. | On-board MPU-to-MCU interface. Confirm installed UNO Q software and Bridge API before implementation. |
| NXP FRDM-MCXN236 | Receive a fixed-point feature vector from UNO Q, validate it, run an approved int8 model, return its result and retain an alive/status message. | USB CDC/MCU-Link VCOM through the powered hub, using the documented LPUART route. No RF measurement is claimed at NXP. |

The confirmed runtime USB topology is UNO Q JUSB1 in host mode to the powered USB-C hub, then the NXP MCU-Link J10 USB device into a hub downstream port. The hub receives its rated PD supply. USB carries the NXP serial stream. The first development connection can use Mac-to-UNO-Q USB. Moving to the board-to-board host topology is a later setup step. Do not attach both cables through an improvised adapter or back-feed power.

## Six proposed link features

The ESP32 Wi-Fi interface and UNO Q gateway collect the measurements. Each window carries source node, window start/end, packet counts and freshness.

| Feature | Unit and method | Source |
|---|---|---|
| RSSI | dBm reported by the associated ESP32 Wi-Fi interface. | ESP32 driver |
| Packet delivery ratio | Delivered application sequences / unique sequences sent. | UNO Q sequence accounting |
| Round-trip time | Milliseconds from a gateway probe to its matching ESP acknowledgement. | UNO Q timestamps |
| Delay jitter | Variation in consecutive matched round-trip times. The exact statistic is documented with its code and training manifest. | UNO Q timestamps |
| Longest loss burst | Count of consecutive missing application sequence numbers in the window. | UNO Q sequence accounting |
| Link availability | Fraction of the window with a verified, responsive node. | UNO Q observations |

Packet loss is mathematically the complement of delivery ratio, so it is not counted as a second independent model feature. SNR is shown only if the specific radio/driver exposes a valid measurement. Do not derive SNR from RSSI. Do not use channel utilization, retries or retransmit counts unless the ESP32 API is verified to provide them.

The NXP output is named **Connectivity Reliability**, never a health score. Its model predicts a pre-agreed network service failure within a pre-agreed horizon. The event definition, horizon, window length, feature scaling and score calibration must be frozen before training. Use labeled trials from the actual radios and test setup. Until those trials and a validated model exist, return `model_unavailable` and show the six measurements without a predictive score. No random numbers, made-up labels or unmeasured SNR.

## Screen and web interface

The panel is 240 × 320 portrait. Keep each page focused and touch targets large.

1. **System overview** shows a single connectivity status, ESP A / ESP B / NXP / UNO Q presence, current local SOS and data freshness. It must not be a dense dashboard of tiny cards.
2. **RF link** shows the connectivity result at the top, six readable metric rows below and a touch-opened trend chart. One chart at a time with units and a labelled time range. The feature values used for a prediction remain visible beside its model version and result age.
3. **Room sensors** groups ESP A and ESP B readings with units and age. The list scrolls. Flame and active SOS use clear words and an icon as well as colour. GPS is shown as location source/status, without implying patient tracking.
4. **Events** shows the latest sensor, connectivity, NXP and response events in time order. A touch selects details. Response actions require a deliberate confirm step.

The website mirrors these views with larger line charts, node filters, a sortable event stream and an expandable raw-reading inspector. Its system trace makes the pipeline inspectable: ESP packet → UNO Q validation/window → NXP inference request → NXP result → saved event → screen refresh. Show units, source, freshness, sequence and inference version. Keep engineering diagnostics behind details. Use no decorative charts without a named quantity and units.

## Work split

- **Codex** owns UNO Q Debian gateway setup, ESP ingest and link-feature pipeline, serial host driver, SQLite history, status APIs, browser dashboard, STM32 display app and system integration. Confirm the exact UNO Q software bridge and screen controller before selecting its UI libraries.
- **Claude Pro** owns only NXP parser, model interface, integer inference integration and target resource tests. Do not let Claude independently invent the target label, feature scaling, serial changes or accuracy claims. Freeze any protocol revision in this file first.
- **Project owner** connects the boards and runs the labelled radio trials with the exact ESP32s, access point and UNO Q supply. No clinical equipment or real patient data.

## Build sequence

1. Confirm UNO Q board variant, OS access, available RAM/storage and which USB role is active. Preserve the direct Mac development connection.
2. Bring up the gateway on UNO Q. Verify its local dashboard and isolated SQLite database.
3. Test ESP A and ESP B one at a time. Capture signed packet sequence, sample values, Wi-Fi RSSI and matched round-trip probes. Check true disconnect and reconnect.
4. Add feature-window storage and a deterministic replay. Keep the score explicitly unavailable.
5. Freeze feature scaling, training labels, prediction horizon, failure criteria and serial protocol. Train/evaluate offline on recorded labeled trials. Hold out entire test sessions, not neighboring samples from the same run.
6. Give Claude the frozen NXP interface. Validate integer output against host-generated golden vectors and report flash, SRAM and execution time.
7. Integrate the model result into the API and dashboard. Show unavailable when stale, malformed, unsupported or unvalidated.
8. Identify the TFT controller and touch controller from the module markings/datasheet. Validate voltage and current. Implement the UNO Q STM32 SPI view, then connect Linux data through the verified Bridge interface.
9. Rehearse the five-minute sequence from a clean local database. Capture one screenshot per view and verify all device/replay labels.

## Hardware facts to reconcile

The current wiring and energy documents still say the fan is rated 0.08 A. The owner has now reported 0.8 A at 12 V. Treat 0.8 A as the current reported value, equivalent to 9.6 W nominal, until the physical label is checked. Reassess the fuse, relay contact rating, ACS712 range/sensitivity, wiring and supply against the actual fan startup current before powering it. Do not use the old 0.96 W assumption in a demo.
