# Teammate 1 · NXP connectivity firmware

Read `../../docs/INTEGRATION.md`, `../../docs/DEMO_PLAN.md` and `../../docs/nxp-connectivity/INTEGRATION_REVIEW.md` first. Work from current main on a separate branch. The confirmed board is FRDM-MCXN236, and its existing SDK firmware is under `firmware/nxp-connectivity/` at repository root.

NXP receives six measured network features from UNO Q over MCU-Link VCOM, emits `TRIARCH-PRED/1`, and preserves the heartbeat. It does not own MQ sensors, the fan, RFID, or door/vent servos. The old safety-core proposal in the MQTT lab is superseded.

Review the parser, generated-model validation, integer range checks, equal-window regression and reconnect behaviour. Coordinate feature definitions and deadlines with the gateway owner. One gateway process owns the serial port. Never invent SNR, a trained score, accuracy or cycle figures. Keep `model_unavailable` until labelled measurements, training and independent evaluation support an artifact.

Only use verified SDK pin/clock routes and record actual linker sizes separately from measured peak memory. SRAM tests are temporary; persistent flashing requires the owner's explicit instruction. Return a branch, commit, commands, results and remaining limitations. Do not edit ESP wiring or the shared REST API.
