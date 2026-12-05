# 60–90 second demo

Open `http://127.0.0.1:8000/?mode=demo` and press **Guide**. Each step navigates for you, and the drill steps run their simulation action. Everything shown comes from the deterministic simulator, labelled **Simulation**. Use device mode only for values the boards actually report.

| t | Step | Point at |
|---|---|---|
| 0:00 | Healthy Node A, Node B and NXP (Connectivity) | Two nodes reporting, six metrics, NXP heartbeat, "model unavailable" |
| 0:08 | Smoke drill → SOS | The air warning crosses the rule twice and a local SOS opens |
| 0:16 | Signed ingestion (Trust & Ledger) | HMAC-verified samples, replays and bad signatures counted, chain intact |
| 0:24 | Response queue | Stable incident ID, opening reason, running timer |
| 0:30 | NXP state (Connectivity) | Request/reply exchange per node. No model means no invented health label. |
| 0:38 | Internet off | WAN loss drill. The page, SOS and database keep working locally. |
| 0:46 | Fan relay ON (BreatheNet) | Relay command |
| 0:52 | ACS712 feedback | Measured current. Feedback comes from current, not the command. |
| 0:58 | Acknowledge | Timeline entry |
| 1:05 | Room check | Return to normal; fresh readings allow resolution |
| 1:12 | Resolve and export | Signed JSON report download |
| 1:20 | Timeline and integrity | Capsule signature verified, ledger intact |
| 1:28 | Restore | End the WAN drill |

**For a real internet test:** run the browser and gateway on the same machine, unplug the uplink or switch off the access point's WAN (not the local Wi-Fi), and say which network was cut. The WAN drill alone is a labelled software flag.

**With hardware:**
- Start `python -m backend.triarch_hub.nxp_host <vcom>` before the demo, so the NXP rows come from the board.
- Set `TRIARCH_FAN_MIN_CURRENT_A` only after measuring the fan.
- Physical relay commands stay held on device data until the actuation path is validated.
