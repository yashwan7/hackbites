# Hydrogen 4.0 assignment 1 · hospital console

Implement and verify the frontend changes in a fresh clone. Staff in one hospital room need to recognize an active SOS, see which readings are current and find the next action quickly. Keep Health primary and measured model fan energy secondary.

```sh
git clone --branch hydrogen/console https://github.com/yashwan7/TRIARCH.git triarch-console
cd triarch-console
git status -sb
```

If already in the assigned clone, verify its branch and preserve existing work. Read README.md, docs/ARCHITECTURE.md, docs/WORK_SPLIT.md and dashboard/src/App.jsx. The other two people are implementing the optional API extensions in parallel. Support the checkpoint and the extended responses.

**Own** dashboard/src/App.jsx, dashboard/src/station.css, new local components or tests inside dashboard and docs/CONSOLE_QA.md. Keep backend, firmware, engineering tools, lockfiles and shared docs untouched. Reuse installed dependencies, typography, illustration and local icons.

1. Keep the three views Ward overview, Response and Energy. Put the active incident and next action first. Show time and source clearly. Keep every sensor reachable in grouped details. Leave advanced and occasional information there. Avoid new tabs, dense grids, decorative percentages or extra charts without a question they answer.
2. In device mode replace the static NXP message with the optional GET /api/continuity contract in docs/WORK_SPLIT.md. Handle absent route, invalid schema, timeout, unavailable, reporting and stale. A failed monitor request must never block station refresh, hide SOS or cause a false green state. Keep last confirmed time explicitly historical. Exclude hardware heartbeat from drill metrics.
3. Distinguish unavailable, warming, stale, disconnected, real zero and false. On gateway loss make cached values visibly historical, disable writes and recover on reconnect. Avoid racing requests and stale responses after switching views. Keep device SOS warnings visible during simulation. Preserve confirmation, acknowledgement, room-check resolution, history, JSON export and the compact kiosk.
4. In Energy optionally show measured coverage and pair IDs from the additive contract when available. Explain a missing comparison briefly. Preserve negative differences as extra use. Do no new estimation in the browser.
5. Verify keyboard navigation, visible focus, dialog focus return, Escape, readable status text independent of colour, screen-reader announcement of important changes without repeating each poll, and touch targets. Check 320×240 kiosk, 390 px phone and desktop with long labels and no horizontal overflow. Prioritize SOS on the smallest screen.

Use an isolated test database and loopback. Mock delayed, missing and stale responses only inside tests. Exercise a full simulated SOS through report download, then check device separation and recovery after gateway loss. Include reproducible steps or tests and concise before/after evidence in docs/CONSOLE_QA.md. Run the production checks.

```sh
(cd dashboard && npm ci && npm run lint && npm run build)
```

No invented readings, patients, locations, savings, device statuses, remote assets, new firmware or physical control. Commit only your files to hydrogen/console. If authorized, push only that branch and return a comparison or PR link targeting codex/hospital-operations. Never merge or force-push. Include commit, changed files, verified sizes, tests actually run and limitations. If you cannot write the repo, return an applicable unified patch and test steps. Deliver working changes.
