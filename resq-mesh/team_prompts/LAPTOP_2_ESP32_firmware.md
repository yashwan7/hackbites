# Teammate 2 · Actual ESP32 nodes

Read the root README, `docs/INTEGRATION.md`, `docs/ESP32_BENCH.md`, `docs/wiring/` and `firmware/esp32_serial_bench/` from the repository root. Branch from current main. The physical board is ESP-WROOM-32, 30-pin Micro-USB, two units. Verify printed GPIO labels against the existing wiring record; do not assign new pins from the MQTT lab contract.

ESP A has OLED, RC522, DHT11, flame, MQ135, LDR and red LED. ESP B has NEO-6 GPS, sound, ultrasonic, IR obstacle, PIR, MQ7, relay, ACS712 and a reported 12 V / 0.8 A fan. MQ3 is not fitted, and no servo is required. Keep the MQ7 heater/interface and ACS712 range as explicit electrical checks. Do not swap the relay role between ventilation and building power isolation.

The integrated gateway accepts signed `node, seq, ts, payload, sig` packets at `/api/ingest`; follow the existing canonical HMAC and per-node keys. Do not reuse the MQTT SOS string signature as a sensor-packet signature. Preserve monotonic sequences across reboot. Send raw or calibrated values with correct units and availability; never fill missing temperature, GPS, occupancy, lux or gas concentration with guessed values.

Coordinate Wi-Fi RSSI and matched gateway probes with Codex for the six-feature pipeline. NXP connects to UNO Q, not to ESP UART pins 16/17. Physical controls stay held until their interfaces are checked. Return source, pin assumptions, sample packets, measured tests and remaining holds. No changes to shared gateway APIs without a documented agreement.
