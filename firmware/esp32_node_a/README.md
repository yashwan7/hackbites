# ESP32-A room safety node

This sketch is the ESP32-A firmware for TRIARCH / REsq-mesh. It reads the
room/environment sensors, shows local status, sounds the local alarm and sends
signed packets to the UNO Q gateway at `POST /api/ingest`.

## Pin allocation

| Module | Pin | ESP32 pin | Note |
|---|---:|---:|---|
| MQ135 `AO` | signal | GPIO34 / ADC1 | Use the documented voltage divider. Do not connect a 5 V analog output directly. |
| MQ135 `VCC/GND` | power | 5 V / GND | The heater needs its rated 5 V rail; do not power it from 3.3 V. |
| LDR divider or module `AO` | signal | GPIO35 / ADC1 | This reports a relative `ldr_pct`, not calibrated lux. |
| DHT11 `DATA` | signal | GPIO4 | Use one effective pull-up to 3.3 V if the carrier does not include it. |
| Flame module `DO` | signal | GPIO32 | The sketch assumes active-low; change `FLAME_ACTIVE_LOW` after checking the board. |
| RC522 `SDA/SS` | select | GPIO27 | `SDA` is the SPI chip-select label on RC522 boards. |
| RC522 `SCK/MOSI/MISO/RST` | SPI | GPIO18/23/19/33 | RC522 is 3.3 V only. |
| OLED `SDA/SCL` | I²C | GPIO21/22 | Default address is `0x3C`. |
| Red LED | anode through resistor | GPIO26 | Cathode to GND; use a series resistor. |
| Buzzer long leg | signal through 230 Ω | GPIO25 | Short leg to GND. This assumes a small low-current piezo. |

Keep every sensor ground connected to the ESP32-A ground. Do not connect the
MQ135 analog output, a 5 V flame output or a 5 V module signal directly to an
ESP32 GPIO. If the buzzer is a high-current active buzzer module rather than a
small piezo, use a transistor/MOSFET driver instead of driving it directly.

## Before flashing

Edit these four constants at the top of `esp32_node_a.ino`:

```cpp
WIFI_SSID
WIFI_PASSWORD
GATEWAY_URL
TRIARCH_KEY_1
```

`TRIARCH_KEY_1` must be the same secret configured on the UNO Q as
`TRIARCH_KEY_1`. Do not commit a real key to the repository.

Install these Arduino libraries:

- DHT sensor library by Adafruit
- Adafruit GFX Library
- Adafruit SSD1306
- MFRC522
- ArduinoJson

Select an ESP32-WROOM-32 compatible board, upload the sketch and open Serial
Monitor at 115200 baud. The node first obtains the UNO Q clock, then spends
about 30 seconds collecting a local MQ135 baseline. During warm-up the packet
has `ready:false`; it does not claim a calibrated gas concentration.

## Packet behavior

- Packets are sent every 3 seconds after the gateway clock is synchronized.
- The sequence number is stored in ESP32 NVS and continues after reboot.
- The HMAC covers `node|seq|ts|canonical_json(payload)` exactly as the Python gateway does.
- An RFID UID is sent only once after a card tap, not continuously. It is sent in uppercase so an enrolled gateway badge can be matched.
- Flame detection or a calibrated relative MQ135 rise turns on GPIO26 and pulses GPIO25 at 2 kHz.
- `mq135` is a raw ADC count. It is deliberately not labelled ppm.

The gateway keeps physical fan control held until the complete ESP32-B relay
and ACS712 path has been bench-validated. This ESP32-A sketch only reads its
own sensors and drives its local indicator/buzzer.
