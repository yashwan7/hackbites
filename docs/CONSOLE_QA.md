# Browser acceptance checks

Build the dashboard. Start a second loopback gateway with an unused database path and port. Use fictional events only.

```sh
TRIARCH_DB="$PWD/.triarch/rehearsal.db" PORT=18632 ./scripts/start.sh
```

- Open / in a clean database. Expect dashes, no history and no savings. Open All sensors, navigate by keyboard, press Escape and verify focus returns. Inspect connections with the optional monitor absent.
- Check 320, 390, 768, 980 and 1440 px widths. At /kiosk check the 320 × 240 browser viewport. Confirm a visible SOS action. The physical panel is a separate test.
- Open /?mode=demo. Raise SOS, acknowledge, confirm the simulated room check, resolve, reload and download the report. Inspect ordered timestamps and integrity. Compare the separate device history.
- Raise a local device SOS in this disposable database. Keep a simulation tab open and check its device warning. Resolve in device mode. Never run this check against a deployed service.
- Stop the gateway while the console stays open. Check the snapshot warning and disabled writes. Restart with the same database and key. Verify recovery. Test internet disconnection independently.
- Follow the Energy instructions for a simulated on/off pair. Check coverage and recompute the difference. Reverse the load order to check extra consumption. Inspect an empty period and verify that the comparison is unavailable.

Record which checks actually ran, the commit and the hardware used. Keep generated evidence outside the repository.

## Integration rehearsal · 4 December 2026

Chrome on the development Mac passed the empty device view, sensor inventory, five overview widths, compact 320 × 240 layout, manual drill through signed report download and the engineering simulation entry. An isolated second check exercised keyboard focus return, interrupted station requests and recovery, the device SOS warning during simulation and the simulated on/off comparison against independently calculated Wh. A zero-duration trial correctly withheld the comparison. The console now prompts the operator to wait for covered samples.

A virtual serial pair exercised the actual reader process through advancing frames and disconnect. This rehearsal used software fixtures. Physical hub operation, WAN removal on the target LAN, metering accuracy and the assembled panel remain pending.

## Console UI/UX, Accessibility & Regression Verification (`hydrogen/console`)

Rebased onto `origin/codex/hospital-operations` (`d83f8de`).

### Changed Files
- [App.jsx](../dashboard/src/App.jsx):
  - **Shadcn hospital-management UI shell**: Left sidebar (`Dashboards` and `Tools` groups + bottom room/mode card), crisp white top context bar (`Room A` + source badge + timestamp), 4-column joined KPI bar (`Room index`, `Open SOS`, `Air · MQ135`, `Fan power`), and `1.4fr / 1fr` split with `room.svg` and `Room conditions` circular `room index` ring, collapsing cleanly into a single-DOM segmented pill tab bar and 2×2 KPI grid on tablet/mobile (`<= 940px`) while keeping `/kiosk` SOS-first at `320×240`.
  - **NXP continuity (`GET /api/continuity`)**: Device-mode-only non-blocking fetch with strict schema validation (`consoleState.js`), explicit `(historical)` confirmation timestamps, failure isolation (`404`, timeout, `500`, invalid schema), and exclusion from simulation (`?mode=demo`).
  - **Concurrency, disconnect & Energy**: Per-stream monotonic sequence tracking + `AbortController` cleanup across view/report switches, WebSocket reconnect backoff + online recovery, `.historical` cached styling on gateway loss (keeping `View SOS` navigable while disabling writes), additive `station.energy` `comparison` / `elapsed_s` / `coverage_fraction` rendering alongside the simulated fan comparison guide (`12 V and 0.8 A`), and negative difference preservation as `"Extra energy used"`.
  - **Accessibility**: Skip link (`#main-content`), `:focus-visible` outlines, `StrictMode`-safe `Modal` focus capture/return + `Escape`, color-independent `"SOS"` nav badge, and transition-only `aria-live="polite"` announcements (silent across routine 5s polls).
- [consoleState.js](../dashboard/src/consoleState.js): Pure formatting (preserving real `0` and `false`), strict `GET /api/continuity` validator/presenter, Energy view helper, and transition-only announcer.
- [station.css](../dashboard/src/station.css): `shadcn/ui` light palette (`#ffffff` workspace/cards, `#fafafa` sidebar, `#f4f4f5` segmented pills, `#e4e4e7` hairline borders, `#18181b` primary controls, `#059669` emerald reporting, `#d97706` amber warnings, `#dc2626` crimson SOS), `44px` minimum touch targets on standard views, `.historical` styling, `overflow-x: clip`, and `320×240` kiosk rules.
- [consoleState.test.mjs](../dashboard/tests/consoleState.test.mjs): Deterministic Node tests for formatting, continuity validation/failures, Energy views, and `aria-live` poll silence.

### Before / After Summary

| Area | Baseline (`d83f8de`) | Updated (`hydrogen/console`) |
| --- | --- | --- |
| Console shell & Ward layout | Dark top-bar shell with 2×2 card grid and inline `Heartbeat` text rows. | `shadcnuikit` hospital-management shell: `#fafafa` sidebar, `#ffffff` top bar & cards, 4-column joined KPI bar, `Room conditions` circular index ring, and responsive segmented mobile tab bar. |
| Continuity contract | Polled `/api/continuity` only when `Heartbeat` was mounted inside modal; dropped `unavailable` / `stale_after_s` details and showed `"Unavailable"` on all errors. | Distinguishes `unavailable`, `reporting` (including `#0`), `stale`, `404` absent route, timeout, HTTP error, and invalid schema with `(historical)` labels and no false green tag on gateway loss. |
| Accessibility & focus | `<i aria-label="Active incident" />` empty dot on nav; `aria-live="polite"` on Ward `<h2>`; basic `previous?.focus?.()` on modal close. | Color-independent `"SOS"` text badge; transition-only `aria-live` status region (silent across 5s polls); `Modal` focus return resilient to React `StrictMode` and post-resolve unmounted openers (`#main-content` fallback); `44px` touch targets and `:focus-visible` rings. |
| Offline & concurrency | Sequential `demo/tick` + live SOS fetches before `station` refresh; `ws` had no reconnect backoff; `"Drill updates paused"` error persisted after reconnect. | Parallel `AbortController`-managed requests per stream; WebSocket reconnect with backoff; transient errors clear on reconnect; `.historical` visual cues across views and kiosk. |

### Observed Checks
- `cd dashboard && node --test tests/consoleState.test.mjs`: **5 passed, 0 failed**.
- `cd dashboard && npm run lint` (`oxlint`): **0 warnings, 0 errors** across 10 files.
- `cd dashboard && npm run build` (`vite build`): Built in `1.03s` (`dist/index.html` `0.47 kB`, `dist/assets/index-CcyPs2I8.js` `277.51 kB`, `dist/assets/index-Drbk-Ddr.css` `29.52 kB`).
- `.venv/Scripts/python.exe -m pytest --import-mode=importlib -q tests/test_continuity.py tests/test_triarch.py`: **23 passed in 6.17s**.
- Headless Chrome CDP QA against isolated temp `TRIARCH_DB` on loopback (`127.0.0.1:18421`):
  - Full simulated SOS -> Acknowledge -> Room check resolve -> Reload -> JSON report download (`schema_version: 1`) -> device DB isolation (`0` live incidents) + device SOS banner visibility during simulation: **PASS**.
  - `1440×900` desktop (`0` overflow), `390×844` phone across views & long room label (`0` overflow, visible controls `>= 42px`–`44px`), and `320×240` `/kiosk` idle & active SOS (`overflowX: false`, `scrollHeight: 240`, `44px` primary SOS button ending at `174.69px <= 240px`): **PASS**.
  - Mocked `GET /api/continuity` (`reporting` `#0`, `stale` `#42`, `404`, invalid schema, excluded in simulation), mocked additive `station.energy` (`comparison_wh: -0.35`, `#10` vs `#11`, `1m 00s elapsed`, `75% coverage`), and gateway disconnect/reconnect recovery: **PASS**.

### Limitations
- Physical hardware, VCOM serial device reads, and live screen-reader speech synthesis on a physical kiosk panel remain pending bench validation.
