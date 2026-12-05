# NXP connectivity firmware (Connectivity Reliability interface)

Scope: the FRDM-MCXN236 side only. It covers the request parser, the fixed-point inference interface, a disabled model stub and host tests. The UNO Q host driver, feature capture, training, API, dashboard and TFT are owned elsewhere (see [DEMO_PLAN](../DEMO_PLAN.md)).

**Status (2026-12-04):** The portable core passes the host suite, the SDK board build links, and a temporary SRAM run on the owner's FRDM-MCXN236 produced a heartbeat and the expected request/reply (see [integration review](INTEGRATION_REVIEW.md)). Flash was not programmed. No model is enabled. Valid requests answer `model_unavailable` or `insufficient`; malformed/replayed requests remain silent.

## Files

| Path | Purpose |
|---|---|
| `firmware/nxp-connectivity/link_protocol.[ch]` | Portable, SDK-free line framing, strict parser, replay/stale/idle logic and response/heartbeat formatting. No heap, no floats. |
| `firmware/nxp-connectivity/link_model.[ch]` | Integer-only int8 kernels (input quantize, dense, requantize) and the model descriptor. Returns `model_unavailable` unless an approved descriptor is compiled in. |
| `firmware/nxp-connectivity/link_model_params.h` | Generated header. It currently holds `LINK_MODEL_AVAILABLE 0`. |
| `firmware/nxp-connectivity/model/manifest.template.json` | The fields the owner must approve, with every value `null`. |
| `firmware/nxp-connectivity/tools/gen_model_header.py` | Builds the header from an approved `model/manifest.json`. It writes the disabled header while any item is pending. `--check` lists them. |
| `firmware/nxp-connectivity/main.c`, `CMakeLists.txt`, `sram.ld` | Board program. It uses the same SDK sources, FRDM pin mux, FRO12M clock and SRAM-only link script as `firmware/nxp-heartbeat`. |
| `tests/nxp-connectivity/` | C test suite (ASan/UBSan), golden-vector runner, independent Python reference, pytest wrapper. |

## Serial behaviour as implemented

LPUART4 (FLEXCOMM4) carries the MCU-Link VCOM at 115200 baud, 8N1, no flow control, ASCII CRLF. RX is interrupt-driven into a 512-byte SDK ring buffer. The main loop writes every output line whole, so heartbeat and result frames never interleave.

**Heartbeat (unchanged):** `TRIARCH-NXP/1 <uint32>\r\n` once per second from boot, starting at 0. `backend/triarch_hub/continuity.py` keeps working without changes. It treats `TRIARCH-PRED/1` lines as malformed and skips them.

**Request** and **result** formats are exactly the proposed ones from the assignment, with no field changes. The firmware handles each complete line as follows:

| Verdict | Condition | Firmware reply |
|---|---|---|
| accepted | Valid syntax and ranges, advancing ID, fresh window, no `-1` | Runs `link_model_infer`. Today: `TRIARCH-PRED/1 <id> none model_unavailable -1 -1 -1` |
| missing input | Any feature is `-1` | `... <id> <version or none> insufficient -1 -1 -1` |
| stale | `window_end` < last fresh `window_end`, or more than 30 s behind the UNO Q clock estimate | `... insufficient -1 -1 -1`. The ID is consumed. |
| replay | ID not ahead of the last ID (serial-number compare, wrap-safe) | **No reply** |
| malformed | Any syntax or range error, bare LF, control or non-ASCII byte | **No reply** |
| oversized | More than 160 bytes before LF | **No reply.** Discards until LF. |
| foreign | Different prefix, e.g. an echoed heartbeat | Ignored |

The parser is strict: base-10 only, single spaces, no sign on unsigned fields, no leading zeros, `-0` rejected. Only the exact `-1` is the unavailable sentinel.

**Clock-free freshness.** The NXP has no UTC clock. It keeps the last fresh `window_end` together with its own millisecond tick and estimates the UNO Q clock from them.

Two nodes may share the same window end with distinct advancing request IDs. An equal end does not refresh the clock anchor, so repeating that window cannot keep it fresh. UNO Q must submit windows in nondecreasing end-time order, associate each request ID with its source node, and reject duplicate node/window submissions. Absolute age checks remain a gateway responsibility, especially after a new NXP clock baseline.

**Resync:**
- No advancing request for 5 s gives a new request-ID baseline. This recovers from a gateway restart or unplug.
- No fresh window for 60 s gives a new time reference. This recovers from a backward step of the UNO Q clock, after up to 60 s of `insufficient`.
- An incomplete line idle for 1 s is dropped.
- A UART overrun drops the partial line so bytes are never spliced together.
- A board reset clears all state. The heartbeat restarts at 0 and the next request sets a new baseline.

### Provisional bounds (not frozen; agree with Codex)

| Field | Accepted range |
|---|---|
| request_id | uint32 |
| window start/end | 0 … 9999999999999 ms, start < end, length ≤ 600000 ms |
| sample_count | 1 … 4294967295 |
| rssi_dbm_milli | −128000 … 0 (ESP32 driver int8 dBm) |
| pdr_permille, availability_permille | 0 … 1000 |
| rtt_ms_milli, jitter_ms_milli | 0 … 60000000 (60 s) |
| max_loss_burst | 0 … 65535 |

## Inference interface (disabled)

The input order follows the protocol: RSSI, PDR, RTT, jitter, max loss burst, availability. The scheme is per-tensor affine int8 with symmetric int8 weights (zero point 0), int32 bias and int32 accumulator. Accumulator overflow is detected and gives `model_unavailable`; it never wraps. A scale is encoded as `mult / 2^shift`, with rounding half away from zero. A final head converts int8 outputs to permille. Any value outside 0…1000 gives `model_unavailable`. The formulas are in `link_model.h`.

**To enable a model (owner only):**
1. Copy `manifest.template.json` to `model/manifest.json`.
2. Fill in every approval field, the quantization parameters, the artifact hash and the golden vectors from the offline host model.
3. Set `"status": "approved"`.
4. Run `python3 tools/gen_model_header.py model/manifest.json -o link_model_params.h`.
5. Run the tests. The golden-vector test then compares the C build, the Python reference and the manifest's expected outputs.

No scaling, label, horizon or calibration values are invented here.

The firmware runs on the Cortex-M33 core only. It does not use or claim an NPU.

## Tests

```sh
make -C tests/nxp-connectivity test          # C suite with -Werror, ASan, UBSan
python3 -m pytest tests/nxp-connectivity -v  # wraps the above, plus reference/generator checks
```

Result on 2026-12-04 (Linux aarch64 VM, gcc 11.4.0, Python 3.10.12, pytest 9.2.0): `202 passed, 0 failed` in the C suite. Pytest gave `5 passed, 1 skipped`. The skip is `test_model_golden_vectors`: **PENDING** until an approved manifest and validated artifact exist.

The C suite covers:
- valid request and response, plus result and heartbeat formatting
- partial frames and the partial-line timeout
- oversized lines, including the exact-boundary case
- 28 bad-line variants (27 malformed, 1 foreign prefix)
- range boundaries
- each missing input
- replay and uint32 ID wrap
- stale windows and clock-step recovery
- timeout, unplug/reconnect and millisecond-tick wrap
- board reset and overrun discard
- int8 kernel arithmetic on hand-computed vectors
- model plumbing (a contrived identity network, not a trained model)

## Build and resource use

Board build command (same toolchain and SDK as the heartbeat):

```sh
cmake -S firmware/nxp-connectivity -B .triarch/nxp-connectivity -G Ninja \
  -DCMAKE_C_COMPILER="$ARM_GCC" -DMCUX_SDK_ROOT="$MCUX_SDK_ROOT"
cmake --build .triarch/nxp-connectivity
arm-none-eabi-size -A .triarch/nxp-connectivity/triarch_nxp_connectivity.elf
arm-none-eabi-readelf -lW .triarch/nxp-connectivity/triarch_nxp_connectivity.elf  # load segment must be 0x20000000
```

**Measured build (Dec 4, 2026, built on the owner's Mac by Codex in the `unoq-gateway` worktree):** `arm-gnu-toolchain-14.2.rel1-darwin-arm64` (GCC 14.2.1) against `~/mcuxpresso/SDK_MCXN236`. `arm-none-eabi-size -A` gives `.text` 16,308 B, `.data` 96 B, `.bss` 1,408 B and `.ARM.exidx` 8 B. One load segment at `0x20000000` holds 0x401c B file and 0x45a0 B (17,824 B) in memory. That is 17.4 KiB of the 128 KiB SRAM, plus the 4 KiB stack reserved by `sram.ld`. Flash use is 0 because the image is SRAM-only, like the heartbeat. A flash variant is now available with `-DTRIARCH_NXP_FLASH=ON` (see Device bring-up). The SDK calls `LPUART_TransferCreateHandle`, `LPUART_TransferStartRingBuffer`, `LPUART_TransferReceiveNonBlocking` and `SysTick_Config` compiled and linked against this SDK.

Cycle counts: configure with `-DTRIARCH_LINK_DIAG=ON`. After each result the board then prints `TRIARCH-NXPDIAG/1 infer_cycles <n>` from the DWT counter. The Dec 4 physical SRAM check reported **54 cycles for the disabled-model stub** on one request. This is not a neural-network benchmark. Parser timing, a trained model's timing and worst-case timing remain pending.

## Device bring-up (one command)

`scripts/nxp_bringup.sh` runs on the computer the FRDM's MCU-Link USB port is plugged into (the Mac bench or the UNO Q). It finds the Arm GCC, SDK, CMake/Ninja and LinkServer, picks the MCU-Link probe and its VCOM port, builds, checks the load segments, loads the image, and runs the hardware self-test. Everything it prints is also written to `.triarch/nxp-bringup.log`.

```sh
scripts/nxp_bringup.sh                  # SRAM image: temporary, a reset/power loss returns to the old flash program
scripts/nxp_bringup.sh --serve          # ...then run the gateway's NXP host on the same port
scripts/nxp_bringup.sh --flash          # persistent flash image; asks you to type FLASH first
scripts/nxp_bringup.sh --test-only      # self-test whatever is already running on the board
```

Overrides: `--port /dev/cu.usbmodemXXXX`, `--probe <serial>`, `--diag`, and the env vars `ARM_GCC`, `MCUX_SDK_ROOT`, `LINKSERVER`, `CMAKE`, `PYTHON`.

**Flash image.** `-DTRIARCH_NXP_FLASH=ON` links `flash.ld`: code, read-only data and the `.data` load image in the 1 MiB flash at `0x00000000` (size from `MCXN236_features.h`), `.data`/`.bss`/stack in the same 128 KiB SRAM window as the bench image. The SDK's MCUXpresso `ResetISR` sets VTOR from the vector table and copies `.data` through the section table, the same mechanism the SRAM image uses. The default build is still the SRAM image. Flash is programmed only when the owner runs `--flash` and confirms.

**Hardware self-test** (`python -m backend.triarch_hub.nxp_selftest <port>`, also run by the script). It holds the same lock as `nxp_host`/`continuity`, writes nothing to the database, and uses a fixed TEST FIXTURE, not measured radio data:

| Check | Sent | Required |
|---|---|---|
| heartbeat | — | `TRIARCH-NXP/1 n` counting up by 1 |
| complete | full request | `model_unavailable -1 -1 -1` (no model) or `ready` with permille values |
| missing | RSSI `-1` | `insufficient -1 -1 -1` |
| replay | same ID again | no reply |
| malformed | bad fields | no reply |
| stale | window 120 s behind | `insufficient -1 -1 -1` |
| alive | later valid request | answered (board not wedged) |

Round-trip times are measured on the host and include USB latency. The test is checked in CI against `tests/nxp-connectivity/board_emulator.c` (the real portable core plus `main.c`'s reply rules) and against a faulty fake that must fail.

**Verified on the owner's board (Dec 5, 2026, 20:27 IST).** `scripts/nxp_bringup.sh` on the Mac found GCC 14.2.rel1 (`~/.mcuxpressotools`), `~/mcuxpresso/SDK_MCXN236`, CMake 3.30 and LinkServer 26.9.130, and selected probe `FIK54L1PUAFFP` (MCU-LINK FRDM-MCXN236, CMSIS-DAP V3.146) with VCOM `/dev/cu.usbmodemFIK54L1PUAFFP3`. SRAM image: text 16,068 B, data 96 B, bss 1,408 B; one load segment at `0x20000000`. LinkServer saw heartbeats 0–3, and the self-test then passed all seven checks (heartbeat 4, 5, 6; complete → `model_unavailable`; missing → `insufficient`; replay and malformed → silence; stale → `insufficient`; alive → `model_unavailable`). Host-measured round trips were 12.9–13.8 ms including USB. Inputs were the test fixture, not radio data. The flash image has not been programmed yet. SDK driver files still emit unused-parameter warnings; the TRIARCH sources do not.

Still manual: pull the USB lead during a send, reconnect, press reset, and confirm the heartbeat restarts at 0 and the self-test passes again; then repeat through the powered hub from the UNO Q.

## Open interface questions (for Codex/owner before freezing)

1. **Jitter statistic:** mean absolute difference of consecutive RTTs, standard deviation, or RFC 3550 smoothing? Which window and minimum sample count?
2. **RSSI aggregate:** mean, median or last value over the window? Is it always a whole dBm (×1000)? A whole-dBm value never collides with the `-1` sentinel.
3. **Rejection replies:** the firmware stays silent on replay, malformed and oversized lines, and the gateway times out. Does Codex want an explicit reject frame instead? That would be a protocol change, so it has to be agreed first.
4. **Stale and missing replies:** these answer `insufficient` because only three states exist. Should stale get its own state?
5. **Constants:** please confirm or replace 5 s ID resync, 30 s stale tolerance, 60 s clock resync, 10 min maximum window, 60 s maximum RTT/jitter, 65535 maximum burst, and 1 s partial-line timeout. What reply deadline will the gateway use?
6. **VCOM ownership:** `continuity.py` opens the port read-only. The request driver must write, and two processes cannot share one serial device. One gateway process should own the port and route `TRIARCH-NXP/1` lines to continuity and `TRIARCH-PRED/1` lines to inference.
7. **Version token without a model:** the firmware sends `none`. Is that acceptable?
8. **Reset detection:** the heartbeat has no boot identifier, so a reset is indistinguishable from loss. Adding one would change the heartbeat contract, so it is not done here.
9. **Missing-input precedence:** `insufficient` currently wins over `model_unavailable` for `-1` inputs, as the assignment says. Please confirm the dashboard treats both as "no score".

## Physical checks still pending

- Continuity monitor integration with the bidirectional serial owner (the physical heartbeat was observed)
- Additional physical replay, missing-input, unplug/reconnect and reset checks over the MCU-Link VCOM; all direct UNO Q-to-NXP powered-hub checks
- DWT cycle counts for parsing and a validated model, plus timing under load (one disabled-stub measurement was observed)
- Golden vectors on target once an approved artifact exists
