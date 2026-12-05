# ESP32 USB bench test

This is the first hardware check for TRIARCH. A bare ESP32 signs a one-time probe over USB. The host sends it through the existing FastAPI ingestion handler, checks duplicate rejection, and verifies the temporary ledger. The firmware configures no sensor or actuator pins. The probe marks sensor data as unready. The test uses a fresh database and never changes the dashboard's existing TRIARCH ledger.

## Connection

For this check, use one bare ESP32 board and a USB data cable to the Mac. Disconnect external wires while the board is unpowered. Read the model from the board or module label before choosing a build target. If the port is missing, check System Information under USB and try another known data cable. [Espressif USB serial guide](https://docs.espressif.com/projects/esp-idf/en/latest/esp32/get-started/establish-serial-connection.html).

## Build, upload and verify

The commands below use the generic classic ESP32 Arduino target. Use the matching board target for an ESP32-S3, C3 or other variant. Native USB boards may need USB CDC on boot enabled. [Espressif Arduino settings](https://docs.espressif.com/projects/arduino-esp32/en/latest/guides/tools_menu.html).

```sh
arduino-cli board list
arduino-cli compile --fqbn esp32:esp32:esp32 firmware/esp32_serial_bench
arduino-cli upload --fqbn esp32:esp32:esp32 --port /dev/cu.YOUR_ESP32_PORT firmware/esp32_serial_bench
.venv/bin/python -m pip install pyserial==3.5
.venv/bin/python -m scripts.esp32_bench --port /dev/cu.YOUR_ESP32_PORT --node 1
```

Uploading replaces the current sketch. Identify the board and preserve any existing firmware you need before uploading. Install the existing TRIARCH Python dependencies before running the host script. For a second board, unplug the first, confirm the new port, repeat with the corresponding build target and run the script with `--node 2`.

A successful run prints that the ESP32 signed a USB probe, the gateway rejected the duplicate, and the temporary ledger verified. This check measures USB transport and signing compatibility. The Wi-Fi transport, node sequencing across reboots, physical sensor calibration and UNO Q deployment are later checks. The UNO Q runs the gateway on its Debian Linux side. [Arduino UNO Q manual](https://docs.arduino.cc/tutorials/uno-q/user-manual/).

## Bench result

On December 3, 2026, a classic ESP32-D0WD-V3 with 4 MB flash passed both node packet formats on one physical board. The gateway accepted the signed frames, rejected each duplicate and verified the temporary ledger. The board still has the USB bench sketch. The original flash image was backed up locally before upload.

The next bench step is the DHT11 temperature and humidity sensor. Identify the module and pin labels before selecting its supply and data pin. That step can use the validated USB path before adding Wi-Fi or driving any output.
