# Hydrogen 4.0 assignment 2 · measured energy backend

Implement, test and document reproducible energy comparisons for TRIARCH, an offline hospital room response prototype. Facilities staff need to explain every displayed Wh on one bench fan circuit. Health remains the main workflow. Start in a fresh clone.

```sh
git clone --branch hydrogen/energy https://github.com/yashwan7/TRIARCH.git triarch-energy
cd triarch-energy
git status -sb
```

If already in the assigned clone, verify its branch and preserve existing changes. Read README.md, docs/ARCHITECTURE.md, docs/WORK_SPLIT.md, backend/triarch_hub/{station,carbon,database,routes}.py and the meter tests. Inspect the Energy component to understand existing nulls and units.

**Own** backend/triarch_hub/station.py (energy projection only), backend/triarch_hub/carbon.py (validated interval handling only), new tests/test_energy_evidence.py and docs/ENERGY_EVIDENCE.md. Use the existing runs and dc_intervals tables. Coordinate first if a different file or migration appears necessary. Leave the frontend, heartbeat, other routes, shared tests, firmware and deployment alone.

1. Extend GET /api/station energy additively using the exact fields and statuses in docs/WORK_SPLIT.md. Preserve every existing field, including signed comparison_wh. Return the IDs of the trials used. Keep hardware and explicitly simulated measurements separate.
2. Check interval arithmetic from ingestion to projection. Accept finite, valid, ready DC voltage and current with meter_ok. Preserve measured zero. Missing or invalid evidence breaks continuity. Count each eligible interval once, with positive duration at most 15 seconds. Exclude gaps and prevent cross-run attribution, including delayed packets. Keep total measured coverage distinct from coverage of a particular run. Explain the integration convention and units.
3. For each run derive elapsed_s and coverage_fraction from actual boundaries and valid seconds. Leave undefined ratios null. Flag inconsistent timing and withhold an unsupported comparison. Consider the simulator clock separately and document it. Avoid hiding missing time by stretching readings across gaps.
4. Compare only the newest consecutive completed baseline then optimized pair with positive measured coverage in each. Mean W = 3600 × Wh / covered seconds. Signed difference in Wh = (baseline mean W − optimized mean W) × optimized covered seconds / 3600. Keep extra consumption negative and a genuine tie zero. Withhold the estimate when evidence is absent or the pair is ineligible. Document that comparing conditions is the operator's responsibility.
5. Supply a hand-checkable deterministic test example with unequal durations. Cover empty DB, one sample, zero, invalid/missing data, exactly 15 seconds and longer gaps, duplicates, delayed samples, run boundaries, incomplete or reversed trials, increases, restart, old records without validated intervals, stale current power and device/drill isolation. Verify the HTTP payload used by the console.

Follow the repository setup and run focused and regression tests in a disposable environment.

```sh
PYTHONPATH=. .venv/bin/python -m pytest --import-mode=importlib -q tests/test_energy_evidence.py tests/test_triarch.py
```

The owner reports a 12 V, 0.8 A fan. Confirm its physical label. A nameplate is nominal only. Never infer actual watts, ward-wide savings, occupied hours, money, carbon credits or clinical outcomes from those ratings. No synthetic production defaults, cloud services or hardware changes. Commit only your files to hydrogen/energy. If authorized, push only that branch and return a comparison or PR link targeting codex/hospital-operations. Never merge or force-push. Return commit, changed files, arithmetic example, checks actually run and limitations. If you lack write access, return an applicable unified patch and test instructions. Deliver implementation, beyond a plan.
