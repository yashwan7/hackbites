# Node A / Node B sensor contract

This is the REST ingest contract used by the integrated gateway (`POST /api/ingest`). The MQTT lab in `resq-mesh/` has its own, different wire format.

## Packet

```json
{"node": "node_breathe_1", "seq": 42, "ts": 1764850000.0, "payload": {...}, "sig": "<hex HMAC-SHA256>"}
```

| Field | Rule |
|---|---|
| `node` | `node_breathe_1` (A) or `node_breathe_2` (B) |
| `seq` | Strictly increasing per node and persisted across reboots. A non-advancing value gets 409 and is counted as a replay. |
| `ts` | Device time in Unix seconds, synced from `GET /api/time`. More than 30 s in the future gets 422. Older than the last sample gets 409. |
| `sig` | HMAC-SHA256 with `TRIARCH_KEY_1` / `TRIARCH_KEY_2` over `node\|seq\|ts\|canonical_json(payload)`. Mismatches get 401 and are counted. |
| Gateway time | Stored on receipt (`devices.last_seen`, `link_samples.gateway_ts`). Freshness is 20 s. |

### Common payload fields (both nodes, all optional except `ready`)

| Field | Range | Meaning |
|---|---|---|
| `ready` | bool | `false` during sensor warm-up |
| `fw` | ≤ 32 chars | Firmware version string |
| `schema_version` | 1–99 | Payload schema version (this document = 1) |
| `rssi_dbm` | −127…0 | `WiFi.RSSI()` at send time |
| `rtt_ms` | 0…60000 | Round trip of the previous accepted POST, measured with `millis()` |
| `tx_attempts` | ≥ 0 | Cumulative POST attempts, including failures. Persist it like `seq`. |
| `tx_fail_streak` | ≥ 0 | Consecutive failed attempts immediately before this packet |
| `period_ms` | 100…600000 | Intended send period |
| `sos` | bool | Physical SOS / panic input, if fitted |

Missing means unknown. Send nothing, or `null`, never `0` for an unread channel.

### Node A (`node_breathe_1`) · ESP32-WROOM-32

| Field | Sensor | Semantics |
|---|---|---|
| `mq135`, `mq135_base` | MQ135 | Raw ADC trend and a locally collected baseline. Not ppm. |
| `temp_c`, `rh_pct` | DHT11 | °C and % RH |
| `flame` | Flame module DO | Digital hazard input |
| `ldr_pct` | LDR | Relative light level, not lux |
| `uid` | RC522 | Sent once per tap. It is a local badge event, not a patient identity. |
| OLED, red LED, buzzer | Outputs | Local only, not reported |

### Node B (`node_breathe_2`) · ESP32-WROOM-32

| Field | Sensor | Semantics |
|---|---|---|
| `mq7_raw` | MQ7 | Raw trend. Experimental until the heater cycle and interface are validated. |
| `sound_rms`, `sound_rms_base` | Microphone module | Relative level. Not dB, not speech. |
| `distance_cm` | Ultrasonic | Distance evidence |
| `obstacle` | IR module | Proximity evidence |
| `motion` | PIR | Motion evidence, not occupancy |
| `lat`, `lng`, `gps_fix` | NEO-6 | `gps_fix="GPS"` only with a valid fix and coordinates. Otherwise the configured building anchor is used and labelled. |
| `current_a`, `voltage_v`, `dc`, `meter_ok` | ACS712 (+ supply sense) | Current is valid only with `meter_ok=true` |
| `relay_state` | Relay GPIO | Actual relay drive state reported by the node |
| `fan_actual` | Legacy | Node-side opinion; the gateway does not rely on it |
| `water_detected`, `water_raw`, `soil_raw`, `soil_pct` | Optional inventory | Report only if connected; otherwise omit |

MQ3 and servo fields remain accepted only for older packets and the labelled simulator. They are not part of this hardware plan.

## Relay and ACS712 feedback

`GET /api/evidence` keeps these separate:

- **Relay command:** what the gateway requested, `cmd.fan_relay`. Physical commands are held on device data until the actuation path is validated.
- **Relay state:** what Node B reports driving (`relay_state`).
- **Measured current:** ACS712 `current_a`, only when fresh and `meter_ok`.
- **Feedback:** derived from current alone.

| Feedback | Condition |
|---|---|
| `CURRENT_DETECTED` | `current_a ≥ TRIARCH_FAN_MIN_CURRENT_A` |
| `NO_CURRENT` | Below that threshold |
| `MEASURED_UNCLASSIFIED` | Current valid but no threshold configured (the default; no threshold is invented) |
| `UNAVAILABLE` | No fresh, validated current |

A relay command alone never shows the fan as running. Set the threshold only after measuring the real fan's idle and running current.

### Electrical safety (no pins assumed here; see `docs/wiring/`)

- Power the 12 V fan from its own supply, switched by the relay contact. The fan current never flows through ESP32 or USB logic power.
- Use a relay module with an optocoupler or transistor driver and a flyback diode. Check that its coil voltage and logic input threshold suit a 3.3 V GPIO.
- ACS712 modules are 5 V parts whose output sits around VCC/2. Scale the output into the ESP32 ADC range (≤ 3.3 V) with a divider, and calibrate zero current with the fan off.
- Join grounds only where the measurement needs it (ACS712 and ESP32 signal ground). Keep the fan's return current off thin logic ground wires.
- Check the relay contact and fuse ratings against the fan's startup current. The owner reports 0.8 A at 12 V, unverified against the label.
