# Claude Pro assignment · NXP heartbeat backend

Implement, test and hand back the change. TRIARCH is an offline hospital room response prototype. Staff need to know whether the companion board is still sending progress. You own this backend feature only. Start in a fresh clone.

```sh
git clone --branch claude/continuity https://github.com/yashwan7/TRIARCH.git triarch-claude
cd triarch-claude
git status -sb
```

If already in the assigned clone, verify its branch and preserve any existing changes. Read README.md, docs/ARCHITECTURE.md, docs/WORK_SPLIT.md (the agreed JSON), docs/BRAIN_BRINGUP.md and firmware/nxp-heartbeat/main.c. The existing SRAM bench program emits a counter. A persistent monitor and its API are your deliverables.

**Own** new backend/triarch_hub/continuity.py, optional new backend/triarch_hub/monitor_nxp.py, tests/test_continuity.py and docs/CONTINUITY.md. Touch backend/merge_engine/service.py only to register your router before any catch-all. Keep the monitor runnable as a Python module within the gateway bundle. Prefer the standard library on Linux and macOS. Coordinate any dependency or shared-file change first.

1. Provide an opt-in, read-only serial monitor for a configured VCOM device at 115200 8N1. Keep serial reads out of HTTP handlers. Handle partial CRLF lines, malformed or oversized input, device loss, bounded retries and clean shutdown. Never auto-select an arbitrary USB device.
2. Parse only the exact TRIARCH-NXP/1 prefix and unsigned decimal uint32 sequence. Require forward progress before reporting. Duplicate, corrupt or out-of-order frames cannot refresh last seen. Cover wraparound, missed frames and a board reset with renewed progress. Explain unavoidable ambiguity after resets.
3. Persist only the latest confirmed observation and monitor status locally with atomic updates. Bound storage. A dead reader must expire even when it cannot write a final update. Handle process restart and backward wall-clock changes conservatively. Keep hardware data separate from drill state.
4. Implement read-only GET /api/continuity exactly as specified in docs/WORK_SPLIT.md, including HTTP 200 with null history before configuration. The console developer depends on this contract. Return no device paths, identities or raw serial text. The gateway must boot and run normally without any board or monitor.
5. Use a fake clock and deterministic input in tests. Include missing configuration, partial lines, initial progress, zero after wrap, duplicates, malformed frames, unplug, stale timeout, dead process, restart recovery and the actual HTTP shape. Document local start/stop commands, timeout rationale and a future physical acceptance check. Label the monitor as evidence of board progress only.

Follow the repository setup. Run the focused suite and regressions in a disposable environment.

```sh
PYTHONPATH=. .venv/bin/python -m pytest --import-mode=importlib -q tests/test_continuity.py tests/test_triarch.py
```

No dashboard changes, firmware, hardware actions, real identities, cloud calls, random data, generated live heartbeats or failover claims. Keep test fixtures out of production. Commit only your files to claude/continuity. If you have repo write access, push only this branch and return a comparison or PR link targeting codex/hospital-operations. Never merge or force-push. Report commit, changed files, checks actually run, failures and pending hardware checks. If you lack write access, return an applicable unified patch, new files and exact test commands. A research summary alone is insufficient.
