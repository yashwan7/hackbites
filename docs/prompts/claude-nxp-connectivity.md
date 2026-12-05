# Claude Pro assignment · NXP connectivity model

Build and test the NXP firmware task described in [the TRIARCH demo plan](../DEMO_PLAN.md). This is one part of a coordinated build. Codex owns the UNO Q gateway, ESP32 packet analysis, serial host, database, API, dashboard, STM32 display program and final integration. Keep your edits limited to firmware/nxp-connectivity/, tests/nxp-connectivity/ and docs/nxp-connectivity/. Work on your own branch from codex/hospital-operations, or return a patch if your Claude setup cannot push a branch. Never commit to main or alter shared API and UI files.

## Product role

TRIARCH is a local hospital-room response demo. NXP returns a Connectivity Reliability prediction from link measurements prepared by the UNO Q. It does not measure radio signals by itself. FRDM-MCXN236 has no built-in Wi-Fi radio. ESP32s provide radio RSSI; UNO Q tracks end-to-end packet sequence, response time and availability. SNR is out of the first model unless the verified radio interface actually supplies it.

The model is not a clinical score. Its prediction target, horizon, failure event, feature scaling, label rules and confidence calibration must be approved by the project owner before a trained score can be enabled. Do not invent them. Until a validated model and labels are provided, answer model_unavailable. The interface must show no numeric prediction for missing, stale, malformed or unapproved model inputs.

## Six feature fields

Use the meanings and source calculations in docs/DEMO_PLAN.md.

1. RSSI, milli-dBm signed integer from the ESP32 Wi-Fi driver.
2. Application packet delivery ratio, integer 0–1000 per mille.
3. Matched gateway probe round-trip time, milli-ms.
4. Delay jitter, milli-ms. The host contract must document the exact statistic.
5. Longest consecutive missing sequence count in the feature window.
6. Link availability, 0–1000 per mille of verified responsive time in the window.

Do not include packet loss as a seventh or redundant model feature. Do not infer SNR from RSSI. Do not derive measurements from assumed ranges or synthetic production values.

## Serial interface

Use the established MCU-Link virtual COM to LPUART4 route. Configure 115200 baud, 8N1, no flow control, ASCII CRLF frames. The serial link must be bidirectional for request and response. Preserve a simple alive/status frame during periods without inference if it does not collide with the request protocol.

Proposed feature request:

    TRIARCH-LINK/1 <request_id> <window_start_unix_ms> <window_end_unix_ms> <sample_count> <rssi_dbm_milli> <pdr_permille> <rtt_ms_milli> <jitter_ms_milli> <max_loss_burst> <availability_permille>

All numeric fields are base-10 integers. Request ID is uint32 and must advance. Timestamps come from UNO Q UTC. PDR and availability are 0–1000. Count is positive. A -1 feature sentinel means unavailable. If a required model input is unavailable, reject inference and return insufficient status. Before freezing parser bounds or adding optional fields, compare with docs/DEMO_PLAN.md and coordinate contract changes with Codex. Do not change field units unilaterally.

Proposed result:

    TRIARCH-PRED/1 <request_id> <model_version> <state> <score_permille> <risk_permille> <confidence_permille>

State is ready, insufficient or model_unavailable. Values are integer 0–1000 when ready, otherwise -1. The score is only enabled after the failure label and prediction horizon have written approval and a validated model artifact exists. Echo request ID to reject stale or mismatched results at the gateway.

## Engineering requirements

- Inspect firmware/nxp-heartbeat/, docs/BRAIN_BRINGUP.md, docs/CONTINUITY.md, the MCXN236 SDK configuration and the verified FRDM pins/clock setup.
- Start with a buildable firmware parser, fixed-point inference interface and disabled model stub. Preserve the existing one-second heartbeat or document exactly how the alive status remains observable.
- Reject malformed, oversized, out-of-range, replayed and stale requests. Handle partial frames, timeouts, disconnect, reconnect, counter wrap and board reset. Bound buffers and avoid blocking inference from starving communication.
- Use integer-only int8 inference. Document input ordering, scaling, zero points, clipping, accumulator width, model version and quantization scheme in a manifest and generated header. Include golden vectors comparing the MCU implementation with a host reference once a validated artifact is supplied.
- Target the MCXN236 Cortex-M33. Report actual flash, SRAM and cycle usage from the real SDK build. Do not claim an onboard NPU without verifying it in primary NXP documentation.
- Keep network metric capture, model training, REST APIs, storage, charts, UNO Q code, TFT code and deployment out of this assignment.
- Never flash the owner's physical board unless the owner specifically asks.

## Deliverables and checks

Provide a buildable source target, parser tests using explicit deterministic inputs, host reference/golden-vector test structure, short device bring-up notes and actual build resource use. Tests must cover valid request/response, partial and oversized lines, malformed fields, sequence replay, stale windows, missing inputs, timeout, unplug/reconnect, heartbeat and reset. Clearly mark model tests pending if the validated artifact is not yet available.

Use fixed known test vectors only. Don't fabricate accuracy numbers. Return the branch/commit or patch, changed files, compiler version, actual commands and results, resource usage, unresolved interface questions and physical checks still pending. Stop before activating prediction until the owner approves the target label, horizon and scaling.

Begin by reviewing the demo plan and existing NXP firmware. Send Codex any proposed protocol change before coding against it.
