# UNO Q and NXP bring-up

The UNO Q runs the TRIARCH gateway on its Debian Linux side. It serves FastAPI, the dashboard and kiosk, and owns SQLite and the application decisions. The FRDM-MCXN236 is the companion microcontroller. This first bench step verifies that it can report its own status. The ESP32 sensor nodes are a later phase.

## USB bench setup

Use a USB-C data cable between the Mac and the UNO Q. Connect the NXP board through the USB port marked MCU-LINK. Each board connects to the Mac for this test. [Arduino Debian guide](https://docs.arduino.cc/tutorials/uno-q/debian-guide/) and [NXP FRDM-MCXN236 getting started](https://www.nxp.com/document/guide/getting-started-with-frdm-mcxn236%3AGS-FRDM-MCXN236).

### Start the gateway on the UNO Q

Build the gateway bundle on the Mac. It contains tracked Python application files and the built dashboard assets. The UNO Q starts it with Python and needs neither Node nor npm. Its first launch installs Python packages. A directory of compatible Linux ARM64 wheels can be supplied through `TRIARCH_WHEELHOUSE` when the board is offline.

```sh
./scripts/gateway-bundle.sh
adb devices -l
adb -s "$UNO_Q_SERIAL" shell 'mkdir -p "$HOME/triarch-gateway"'
adb -s "$UNO_Q_SERIAL" push .triarch/uno-q/triarch-gateway.tar.gz /home/arduino/triarch-gateway/gateway.tar.gz
adb -s "$UNO_Q_SERIAL" shell -t 'cd "$HOME/triarch-gateway" && tar -xzf gateway.tar.gz && OTEL_SDK_DISABLED=true ./scripts/start.sh --prebuilt'
```

Use the UNO Q serial number from `adb devices -l`. When the gateway is listening, forward it over USB from a second terminal.

```sh
adb -s "$UNO_Q_SERIAL" forward --no-rebind tcp:18800 tcp:8000
curl -fsS http://127.0.0.1:18800/api/health
```

The [dashboard](http://127.0.0.1:18800/) and [kiosk](http://127.0.0.1:18800/kiosk) should then open on the Mac. The gateway listens only on the UNO Q loopback interface during this bench test. Use `adb -s "$UNO_Q_SERIAL" forward --remove tcp:18800` to remove the forward. A reboot requires starting the gateway again. [Arduino USB port forwarding](https://docs.arduino.cc/tutorials/uno-q/remote-access/).

### Run the NXP heartbeat

Use the extracted MCXN236 SDK that includes the FRDM `hello_world` example, a GNU Arm Embedded toolchain, CMake, and Ninja. The build reuses verified UART pin routing and clock configuration from the SDK, and links all loadable sections into SRAM.

```sh
cmake -S firmware/nxp-heartbeat -B .triarch/nxp-heartbeat -G Ninja \
  -DCMAKE_C_COMPILER="$ARM_GCC" -DMCUX_SDK_ROOT="$MCUX_SDK_ROOT"
cmake --build .triarch/nxp-heartbeat
arm-none-eabi-readelf -lW .triarch/nxp-heartbeat/triarch_nxp_heartbeat.elf
LinkServer probes
LinkServer run --probe "$NXP_PROBE" --update-mode none \
  --mode "serial:$NXP_SERIAL_PORT:115200" \
  --exit-mark 'TRIARCH-NXP/1 3' --pass-mark 'TRIARCH-NXP/1 3' \
  --exit-timeout 12 MCXN236:FRDM-MCXN236 \
  .triarch/nxp-heartbeat/triarch_nxp_heartbeat.elf
```

Set `ARM_GCC` to the compiler path, `MCUX_SDK_ROOT` to the SDK directory, and use the connected probe serial and its VCOM device path. Check that the ELF load segment is in SRAM at `0x20000000` before running. Watch for `TRIARCH-NXP/1 0` through `TRIARCH-NXP/1 3`. Resetting the NXP clears the SRAM application and returns to its existing flash firmware.

## Verified on December 3, 2026

- UNO Q booted as 64-bit Debian 13. The gateway installed in a new `~/triarch-gateway` folder and served its health endpoint, dashboard, kiosk, built assets and demo room data over USB.
- The FRDM-MCXN236 ran the TRIARCH heartbeat from SRAM on the actual board. The MCU-Link virtual serial port returned consecutive frames.
- A real heartbeat was read from the NXP on the Mac and passed to the UNO Q over USB while its gateway was running. That was a bench relay. A direct, continuously monitored connection between the two boards is the next milestone.
