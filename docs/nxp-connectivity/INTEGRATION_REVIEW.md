# NXP integration review — December 4, 2026

Reviewed Claude's `bd438df` on the owner's Mac, then combined the fixes with `integration/demo-ready` at `d23c801`.

## Fixes

1. The board build failed because `main.c` used `LINK_MODEL_NONE_VERSION`, but that constant existed only in the generated header included by `link_model.c`. Move the public wire token to `link_model.h`; update the generator and its disabled output together. This avoids including an eventual generated model and its weights twice.
2. The original parser rejected equal window-end timestamps. ESP A and B can legitimately share a window end. Accept an equal end under a new request ID without refreshing the clock anchor. Keep replay rejection and the 30-second age bound. Add a regression covering two requests, duplicate IDs and expiration of an unchanged window.

## Observed checks

- Mac host C suite with AddressSanitizer and UndefinedBehaviorSanitizer: **209 passed, 0 failed**.
- NXP pytest wrapper: **5 passed, 1 skipped**. The skip is the trained-model golden-vector test; no approved artifact exists.
- Combined integration checks: **121 Python tests passed, 1 skipped**, **5 frontend state tests passed**, oxlint succeeded, and the Vite production build succeeded. The full Python count includes the NXP wrapper above.
- SDK build with diagnostics enabled: GNU Arm GCC 14.2.1, the installed MCXN236 SDK, Cortex-M33, `-Os`. Build and link succeeded. SDK/newlib warnings remain; this is not a warning-free build.
- ELF load segment is wholly in SRAM at `0x20000000`, file size 16,412 bytes, memory size 17,824 bytes. The linker reserves another 4,096 bytes for stack. This is a link-time allocation, not a measured stack high-water mark. Flash is not part of this image.
- MCU-Link selected the connected FRDM-MCXN236. No probe firmware update was requested.
- LinkServer loaded the SRAM image and observed heartbeats 0 through 3. A fixed **test fixture**, not measured radio data, produced:

```text
TRIARCH-PRED/1 1 none model_unavailable -1 -1 -1
TRIARCH-NXPDIAG/1 infer_cycles 54
```

The 54-cycle observation measures only the disabled-model stub. It says nothing about trained-model accuracy or inference speed. No persistent flash programming was performed. Reset/power loss removes the temporary program.

## Next integration steps

1. One UNO Q process must own the NXP serial device in read/write mode. It routes heartbeat lines to continuity and prediction replies to the pending request; the existing standalone continuity reader must not run alongside it on the same port.
2. Bind every request ID to node, window, input values and model version. Expire unmatched/late replies and show no score for `insufficient`, `model_unavailable`, timeout or disconnect. Accept `none` as the disabled model version.
3. Settle and document the acquisition statistics, sample-count meaning and gateway deadline before implementing the feature sender. The README's remaining protocol questions are still open; the firmware bounds do not establish a training contract.
4. Validate the direct UNO Q powered-hub link, serial recovery and board reset. The observed physical check was **Mac ↔ NXP**, not UNO Q ↔ NXP.
5. Collect labelled measurements and validate the model and manifest generator before enabling inference. A filled template alone is not evidence that training, calibration or artifact validation passed.

UNO Q separately runs the earlier `d83f8de` gateway at `/home/arduino/triarch-gateway`, reachable on the Mac through USB at `http://127.0.0.1:18800/`. That deployment passed its health and live station checks; the newer Command console in this Git branch still needs deployment. Automatic gateway restart and the TFT remain pending.
