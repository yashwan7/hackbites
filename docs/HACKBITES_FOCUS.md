# Five minutes with TRIARCH

> Release context: REsq-mesh emergency coordination is the main product. Read [INTEGRATION.md](INTEGRATION.md) for current ownership, branch inclusion and runtime boundaries. Older scenario-specific text below is supporting history.

**Theme · Health**
A ward team can receive a room SOS, acknowledge it and leave a verifiable record for the next shift while internet access is down. The same gateway lets facilities staff compare one model fan's energy use.

## Rehearsal

| Time | Show | Evidence to point at |
|---|---|---|
| 0:00–0:35 | Open the device overview. Explain Room A and show All sensors briefly. | Source, sample times and honest gaps. Keep maintenance details collapsed during the emergency. |
| 0:35–1:20 | Switch to Simulation. Choose Normal conditions, then Smoke alert in Run drill. | The warning names the room and opens a local SOS. Explain the drill label. Use software inputs throughout. |
| 1:20–2:15 | Open Response. Acknowledge. Refresh the page. | The same incident stays open. Point to elapsed time and acknowledgement. Staff still need to check the room. |
| 2:15–3:10 | Choose Normal conditions, then confirm a simulated room check and resolve. Download the JSON. | Show actual recorded times, stable incident ID and export integrity. Reopen history after refresh. |
| 3:10–4:05 | Explain local operation. With the browser and gateway on the same laptop, disconnect WAN and repeat a manual SOS if rehearsed. | Show that actions and history still work. State which network was actually disconnected. A software outage toggle alone demonstrates a drill. |
| 4:05–4:45 | Open Energy. Use a completed simulation pair prepared beforehand. | Show trial IDs, mean power, covered duration and the signed difference. Explain what would need real metering. |
| 4:45–5:00 | Return to Response. | Close on the time to acknowledge and the retrievable record. |

Prepare the energy pair using the expandable instructions in Simulation → Energy. Wait for at least two post-start samples per period and confirm coverage before stopping. Keep the simulation label visible. If the comparison is unavailable, explain which evidence is missing.

## Questions from judges

- **Why all the sensors?** Air, temperature, humidity and relative sound give context. A manual call works independently. Corridor and maintenance readings help staff decide what to inspect. All channels have an owner in the wiring review.
- **What survives an outage?** Stored history and local software can work without WAN. Losing power or the path to the gateway interrupts new actions. NXP progress is one independent observation.
- **What did you measure?** Report recorded response times. Quote physical watt-hours only after meter validation. A single model load cannot establish hospital-wide savings.
- **What is next?** Validate the board interfaces, measure the fan under comparable conditions and rehearse recovery with the target hardware.

Follow the event organizer's current instructions on disclosure of earlier work. The sources file identifies prior projects.
