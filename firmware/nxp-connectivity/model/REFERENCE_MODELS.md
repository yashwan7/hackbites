# REsq-mesh reference models and the TRIARCH contract

Reviewed on December 5, 2026, against `github.com/yashwan7/REsq-mesh` at commit `6388d1b`. The decision is to keep TRIARCH's NXP result at `MODEL_UNAVAILABLE`.

None of the three reference models can be fed TRIARCH's six measured link metrics without inventing inputs. The firmware's disabled-model path stays in place until a model is trained on these six metrics, from recorded and labelled trials, and approved through `manifest.json`.

## TRIARCH contract

These six metrics are computed by the gateway (`backend/triarch_hub/linkhealth.py`) and sent as `TRIARCH-LINK/1`:

| # | Metric | Unit in request | Source |
|---|---|---|---|
| 1 | RSSI | milli-dBm | Mean `rssi_dbm` reported by the ESP32 |
| 2 | Packet delivery ratio | ‰ | Delivered / attempts (ESP counter), or / expected (declared period) |
| 3 | RTT | milli-ms | Mean `rtt_ms` of the node's previous accepted POST |
| 4 | Jitter | milli-ms | Mean absolute difference of consecutive RTTs |
| 5 | Max loss burst | count | Largest `tx_fail_streak`, or largest receipt gap in periods − 1 |
| 6 | Availability | ‰ | Fraction of the window the node counted as fresh (20 s rule) |

## Reference models

| Model | Verified | Inputs | Why it cannot be used for TRIARCH |
|---|---|---|---|
| Nirantara INT8 `ml/nirantara_network/nirantara_network_model_int8.tflite` (548,336 B) | Yes. SHA-256 `e4875d1643ebb1ac08284e64e41f5307b068eca018527a4291cb14f7787aae9d`. Input int8 `[1,22]`, scale 0.11253108829259872, zero point 74. Output int8 `[1,3]`, scale 0.00390625, zero point −128. The published golden vector reproduces `[-128, 75, -75]` → `DEGRADING` on the host interpreter. | 22 | The inputs are `sample_index`, latency/jitter/loss/DNS for two internet links, heart rate, bed force, acceleration, PIR, bed distance, GPS lat/lon, fall flag, high-HR flag, red-flag count, primary/backup link up and ESP-NOW active. Roughly 16 of these are not measured by TRIARCH, including patient vitals it must not invent. The scaler is centred on fixed GPS coordinates (scale 0.0025°) and on a sample counter, so it encodes the synthetic training setup rather than link physics. Training used a 120,000-row synthetic CSV that is not published. |
| `predict_wireless_link` in `firmware/nxp_mcxn236/src/ml_inference.cpp` | Source only. The model array it names was not separately verified. | 6 | Its inputs are RSSI, SNR, PER, retries, channel-busy ratio and jitter. SNR, retry count and channel-busy ratio are not available from the ESP32 Arduino Wi-Fi API in this setup, and the project plan forbids deriving SNR from RSSI. |
| `ml/network_anomaly/model.tflite` | Metadata only | 4 | Its inputs are latency, jitter, loss % and DNS time. DNS resolution time does not exist on a local ESP-to-gateway link. The reported 100% accuracy comes from synthetic data. |

The REsq-mesh documentation reports about 10.3 ms inference for its board build. That figure was not measured here and is not claimed for TRIARCH. The host interpreter call took about 6 µs on an x86 container, which says nothing about the Cortex-M33.

## Re-checking an artifact

```sh
pip install ai-edge-litert numpy
python3 firmware/nxp-connectivity/tools/verify_reference_model.py /path/to/nirantara_network_model_int8.tflite
TRIARCH_REFERENCE_MODEL=/path/to/model.tflite python -m pytest tests/test_reference_model.py
```

## Path to a real TRIARCH model

1. Collect labelled trials with the actual ESP32s, access point and UNO Q. Use the six metrics above from `GET /api/connectivity` and the stored `link_samples`.
2. Freeze the failure event, horizon, window length, scaling and calibration in `manifest.json`, with owner approval.
3. Train offline. Hold out whole sessions.
4. Generate `link_model_params.h` with `tools/gen_model_header.py`, add golden vectors, and run the C, Python and on-board checks.
5. Extend the reply to `TRIARCH-PRED/2` with an explicit class label (`HEALTHY`, `DEGRADING`, `CRITICAL`). Until then, a `ready` reply is shown as `UNLABELLED` and never as a health state.
