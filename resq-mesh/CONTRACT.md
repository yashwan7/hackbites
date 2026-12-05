# REsq-mesh MQTT simulator contract (v1.0 compatibility format)

**Scope: the standalone software lab only.** This file does not authorize hardware rewiring. The integrated REST path and actual ESP32/NXP roles are defined in [the integration review](../docs/INTEGRATION.md). The historical FRDM safety-core, MQ3 and servo actions below describe simulator fixtures; they are not implemented on the connected boards. Do not copy these actuator assumptions into firmware.
If any field must change, change it here first and tell all four people.
Reference implementation of every rule below: `resq/sim.py`, `resq/score.py`, `resq/security.py`.

## 1. Network

| Item | Value |
| --- | --- |
| Wi-Fi | Local hotspot/router, **internet NOT required** |
| MQTT broker | Local lab broker at `127.0.0.1:1883` (use `mosquitto.conf`); UNO Q LAN deployment pending |
| Building ID | `b1` |
| Encoding | UTF-8 JSON, one object per MQTT message, no trailing newline |

## 2. MQTT topics

| Topic | Publisher | When | QoS | Payload |
| --- | --- | --- | --- | --- |
| `resq/b1/r1/env` | ESP32 #1 | every 1 s | 0 | `{"mq135":1.02,"mq3":0.98,"temp":27.4,"hum":55.0,"sound":31,"lux":318,"flame":false,"score":100,"level":0,"relay_on":true,"ts":123}` |
| `resq/b1/r1/power` | ESP32 #2 | every 1 s | 0 | `{"amps":0.61,"overload":false,"ts":123}` |
| `resq/b1/people` | ESP32 #2 | on each RFID tap | 1 | `{"inside":3,"event":"in","tag_hash":"177613c3b4357533","ts":123}` |
| `resq/b1/alert` | ESP32 #1 | when the FRDM level rises, and on reset | 1 | `{"hazard":"fire","level":3,"actions":["appliance power CUT","vent servo OPEN","exit door UNLOCKED","buzzer ON"],"ts":123}` |
| `resq/b1/cmd` | gateway / ESP32 #2 | on event | 1 | `{"cmd":"reset"}` or `{"cmd":"overload"}` (ESP32 #1 forwards to FRDM over UART) |
| `resq/b1/<node>/status` | each node (`esp1`, `esp2`), and ESP32 #1 on behalf of `frdm` | on connect + MQTT last will | 1, **retained** | `online` / `offline` (plain text) |
| `resq/city/sos` | ESP32 #1 | level reaches 2 or 3; **re-send the same packet every 5 s until acked** | 1 | see section 4 |
| `resq/city/ack` | city console | on each SOS (and each retry) | 1 | `{"sos_id":"b1-1042","hospital":"…","blood_bank":"…","eta_min":3,"responders":["FIRE-1","AMB-1"]}` |

Field meanings:
- `mq135`, `mq3`: **ratio to the clean-air baseline** (1.00 = clean, 2.00 = double). Baseline = mean of 2 minutes of raw ADC after a 3-minute warm-up, measured at boot.
- `sound`: 0–100 (map the sound module's analog output; a digital-only module sends 0 or 100).
- `lux`: raw LDR ADC value scaled 0–1000 (darker = lower; smoke lowers it).
- `ts`: seconds. Use GPS epoch time when the GPS has a fix, otherwise seconds since boot. The servers stamp their own receive time, so `ts` is informational.
- `hazard`: one of `gas`, `fire`, `overload`, `distress` (`reset` only in alerts).

## 3. Historical simulator score and escalation (not physical FRDM firmware)

```
penalty(v, good, bad, max) = 0 if v <= good; max if v >= bad; else max*(v-good)/(bad-good)
score = 0 if flame else clamp(floor(100 - penalty(mq135,1.2,2.0,55) - penalty(mq3,1.2,2.0,45) - penalty(temp,32,45,25) + 0.5), 0, 100)
bands: >= 70 safe, 50-69 warn, < 50 danger
```
The simulator supplies explicit fixture temperatures. Physical code must report missing/stale temperature as unavailable; never substitute 27 °C.

| Level | Condition | Debounce | Local actions (FRDM only) | Latched? |
| --- | --- | --- | --- | --- |
| 0 | score >= 70 | – | all normal, relay ON | – |
| 1 Warn | 50 <= score < 70 | 3 s | exhaust fan ON, OLED warning | no (clears when score >= 75 for 10 s) |
| 2 Danger | score < 50, **or** `overload` cmd, **or** `distress` cmd | 3 s (score), immediate (cmds) | fan ON, vent servo OPEN, buzzer ON; overload also cuts the relay | **yes, until reset** |
| 3 Fire | flame sensor active | 500 ms continuous | relay CUT, vent OPEN, exit-door servo UNLOCK, buzzer ON | **yes, until reset** |

Hazard name: flame → `fire`; overload cmd → `overload`; score < 70 → `gas`; distress cmd → `distress`.
Reset = physical button on the FRDM **or** `{"cmd":"reset"}`. ESP32 #1 then publishes an alert `{"hazard":"reset","level":0,"actions":["warden reset","relay ON"]}`.
Distress = ESP32 #1 sound > 85 for 2 s continuous. Overload = ESP32 #2 current > 1.5 A for 1 s (demo load: 12 V DC fan or bulb, ~0.6 A).

## 4. Signed SOS packet

```json
{"sos_id":"b1-1042","bid":"b1","lat":12.92300,"lon":77.51500,"hazard":"fire","severity":3,
 "score":0,"inside":4,"ts":123,"seq":1042,"hmac":"<64 lowercase hex>"}
```
- `seq`: counter stored in ESP32 NVS (Preferences); increment and save **before** sending, so it never repeats after a reboot. `sos_id = "b1-" + seq`.
- `severity` = the FRDM level (2 or 3). `inside` = latest people count (ESP32 #1 subscribes to `resq/b1/people`).
- `lat`/`lon`: GPS if fix, else the registered building coordinates.
- **HMAC-SHA256** over this exact ASCII string (NOT over the JSON):
  ```
  snprintf(buf, sizeof buf, "%s|%s|%.5f|%.5f|%s|%d|%d|%d|%lu|%lu",
           sos_id, bid, lat, lon, hazard, severity, score, inside, ts, seq);
  ```
  Key = shared secret (`RESQ_KEY`, same on ESP32 #1 and the city laptop). Output = 64 lowercase hex chars.
- **Test vector (firmware must reproduce it before anything else):**
  key `test-key`, string `b1-101|b1|12.92300|77.51500|fire|3|0|4|1764950400|101`
  → `fe436aa69aec34eb065568c73596cf86853f5361e0377c1c6938da672a315a1f`
- Retry: re-send the **identical** packet every 5 s until an ack with the same `sos_id` arrives; then show `Help coming · ETA <eta_min> min` on the OLED. If the level rises (2 → 3) while waiting, send a NEW SOS (new seq) instead.
- The console rejects: wrong HMAC, unknown hazard, missing field, a lower/reused `seq`, and a copy of an old packet arriving after 30 s of silence (replay).

## 5. Superseded UART proposal — do not wire this route

The following JSON is historical simulator design context only. The actual NXP link is UNO Q ↔ MCU-Link VCOM using `TRIARCH-LINK/1` and `TRIARCH-PRED/1`; see `../docs/nxp-connectivity/`. No FRDM-to-ESP UART pin allocation is approved here.
One JSON object per line, terminated by `\n`, max 200 bytes.

FRDM → ESP32 #1, every 500 ms and immediately on any level change:
```json
{"mq135":1.02,"mq3":0.98,"flame":0,"score":100,"level":0,"hazard":"none","relay":1,"vent":0,"door":0}
```
ESP32 #1 → FRDM:
```json
{"cmd":"temp","v":27.4}      every 2 s
{"cmd":"distress"}           on distress detection
{"cmd":"overload"}           forwarded from MQTT resq/b1/cmd
{"cmd":"reset"}              forwarded from MQTT resq/b1/cmd
```
ESP32 #1 marks `resq/b1/frdm/status` = `offline` if no FRDM line for 3 s, `online` when lines resume. The FRDM keeps acting on its own if the UART dies.

## 6. Privacy

The real RC522 is on ESP32 A. For this lab, RFID UIDs must never leave the node. Only `tag_hash` = first 16 hex chars of HMAC-SHA256(key, UID in uppercase hex) is published. People tap in only with consent; the dashboard shows counts, not identities.
