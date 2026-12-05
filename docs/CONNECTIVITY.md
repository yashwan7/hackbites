# Connectivity: link metrics and the NXP processor

The question this answers is whether each room node is still getting through, and what the NXP says about it. The NXP measures no radio itself. It classifies the six metrics the gateway prepares.

## Six metrics (gateway, `backend/triarch_hub/linkhealth.py`)

Each window covers `TRIARCH_LINK_WINDOW_S` seconds (default 60). This is a display and request window, not a trained model parameter. Each metric reports its method, and is `null` when its inputs are missing.

| Metric | Method | Needs from the ESP32 (signed payload) |
|---|---|---|
| `rssi_dbm` | Mean in window | `rssi_dbm` = `WiFi.RSSI()` |
| `pdr` | Delivered / attempts (`counters`), or delivered / expected (`period`) | `tx_attempts` (cumulative), or `period_ms` |
| `rtt_ms` | Mean in window | `rtt_ms` = round trip of the previous accepted POST |
| `jitter_ms` | Mean \|ΔRTT\| of consecutive values | Two or more `rtt_ms` |
| `max_loss_burst` | Largest `tx_fail_streak`, or largest receipt gap in periods − 1 | `tx_fail_streak`, or `period_ms` |
| `availability` | Fraction of the window the node was fresh. Each packet covers up to 20 s, the same rule as the room view. | None (gateway receipt time) |

Node status is `REPORTING` (a packet within 20 s), `STALE` or `NO_DATA`. The current ESP32-A sketch retries a failed POST with the same sequence number, so sequence gaps cannot reveal losses. That is why the delivery ratio uses the node's own attempt counter.

## NXP wire protocol

The FRDM-MCXN236 uses MCU-Link VCOM ↔ LPUART4 at 115200 8N1 with CRLF line endings. Full detail is in [the firmware README](nxp-connectivity/README.md).

```text
→ TRIARCH-LINK/1 <request_id> <window_start_ms> <window_end_ms> <samples> <rssi_mdBm> <pdr_‰> <rtt_µs> <jitter_µs> <max_loss_burst> <availability_‰>
← TRIARCH-PRED/1 <request_id> <model_version> <ready|insufficient|model_unavailable> <score_‰> <risk_‰> <confidence_‰>
← TRIARCH-NXP/1 <heartbeat counter>            (once per second)
```

An unavailable input is sent as `-1`. The gateway maps firmware states as follows:

| Firmware | Gateway state | Meaning |
|---|---|---|
| `model_unavailable` | `MODEL_UNAVAILABLE` | No approved model. This is today's answer for complete inputs. |
| `insufficient` | `INSUFFICIENT_DATA` | An input was `-1`, or the window was stale |
| No reply in `--timeout` | `NO_RESPONSE` | Stored with `error=timeout` |
| `ready` | `UNLABELLED` | PRED/1 has no class label. A label (`HEALTHY`, `DEGRADING`, `CRITICAL`) needs PRED/2 with an approved model. |

`HEALTHY`, `DEGRADING` and `CRITICAL` are reserved for a future approved, labelled model. "Last valid prediction" stays empty until then.

## Running the host on the gateway

```sh
.venv/bin/python -m backend.triarch_hub.nxp_host /dev/ttyACM0 --period 10 --timeout 3
curl -s http://127.0.0.1:8000/api/connectivity | python3 -m json.tool | head -40
```

- **One serial owner:** the host holds the same lock as the read-only `continuity` monitor, so only one of them can run. Use the host when requests are needed.
- **Heartbeat behaviour:** heartbeat handling is the existing continuity logic, so `/api/continuity` and the hospital console are unchanged.
- **Matching replies:** replies are matched by request ID. A foreign, malformed or late reply is never applied to another request.
- **Storage:** rows go to `nxp_predictions` in the device database. The host never rewrites gateway room state.

The simulation runs the same request through a firmware-equivalent stand-in on every drill tick, labelled `simulated`. The `Weak link` drill adds failed attempts and slower replies.

## Failover

The console is served by the local gateway, so it keeps working without internet. Internet reachability is not measured. The WAN drill is a labelled software flag. Real WAN detection and a second radio path are pending.

## Tests

`tests/test_connectivity.py` covers:

- window arithmetic: counters, the period fallback, counter reset, a stale carry-in
- request and reply encoding
- the host over a pseudo-terminal fake board: heartbeat, a foreign reply, a malformed reply, a timeout
- gateway request lines parsed by the **real firmware C parser** (golden runner)
- the API in demo and live modes, the weak-link drill, fan feedback and integrity counters

`tests/test_reference_model.py` checks the REsq-mesh artifact when `TRIARCH_REFERENCE_MODEL` is set.
