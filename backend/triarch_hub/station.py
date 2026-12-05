"""Public hospital console projection. No legacy resource fixtures or personal fields."""

import math
import time

from . import incident_archive
from .breathenet_engine import N1, N2, fresh, public_room
from .database import rows

FIELDS = {
    N1: ("mq135", "temp_c", "rh_pct", "flame", "ldr_pct", "servo_actual"),
    N2: (
        "sound_rms",
        "motion",
        "obstacle",
        "distance_cm",
        "water_detected",
        "water_raw",
        "soil_pct",
        "soil_raw",
        "mq7_raw",
        "fan_actual",
        "sos",
    ),
}


def reading(state, node, now):
    sample = state["nodes"].get(node)
    if not sample:
        return {"status": "missing", "ts": None, "values": {}}
    status = (
        "stale"
        if not fresh(state, sample, now)
        else "warming"
        if not sample.get("ready", True)
        else "reporting"
    )
    values = (
        {k: sample[k] for k in FIELDS[node] if k in sample}
        if status == "reporting"
        else {}
    )
    if node == N2 and status == "reporting" and sample.get("gps_fix") == "GPS":
        values["gps"] = [sample["lat"], sample["lng"]]
    return {"status": status, "ts": sample["ts"], "values": values}


def _finite_number(value):
    return (
        isinstance(value, (int, float))
        and not isinstance(value, bool)
        and math.isfinite(value)
    )


def _valid_interval_clause(prefix=""):
    col = lambda name: f"{prefix}{name}"
    return (
        f"{col('ts')} IS NOT NULL AND {col('seconds')} IS NOT NULL AND {col('wh')} IS NOT NULL "
        f"AND {col('seconds')} > 0 AND {col('seconds')} <= 15 AND {col('wh')} >= 0 "
        f"AND abs({col('ts')}) < 1e308 AND abs({col('seconds')}) < 1e308 AND abs({col('wh')}) < 1e308"
    )


def energy(db, state, now):
    meter = state.get("meter") or {}
    power_w = meter.get("power_w")
    meter_ts = meter.get("ts")
    current = (
        bool(meter.get("verified_dc"))
        and _finite_number(power_w)
        and power_w >= 0
        and _finite_number(meter_ts)
        and fresh(state, meter, now)
    )
    valid_total = _valid_interval_clause()
    totals = dict(
        db.execute(
            f"SELECT sum(CASE WHEN {valid_total} THEN wh END) wh, "
            f"sum(CASE WHEN {valid_total} THEN seconds END) seconds FROM dc_intervals"
        ).fetchone()
    )
    valid_d = _valid_interval_clause("d.")
    runs = rows(
        db,
        f"""SELECT r.id, r.mode, r.start, r.stop,
            sum(CASE WHEN d.id IS NOT NULL AND {valid_d} THEN d.wh END) wh,
            sum(CASE WHEN d.id IS NOT NULL AND {valid_d} THEN d.seconds END) seconds,
            min(CASE WHEN d.id IS NOT NULL AND {valid_d} THEN d.ts - d.seconds END) first_sample,
            max(CASE WHEN d.id IS NOT NULL AND {valid_d} THEN d.ts END) last_sample,
            3600.0 * sum(CASE WHEN d.id IS NOT NULL AND {valid_d} THEN d.wh END)
                / nullif(sum(CASE WHEN d.id IS NOT NULL AND {valid_d} THEN d.seconds END), 0) mean_w,
            sum(CASE WHEN d.id IS NOT NULL AND NOT ({valid_d}) THEN 1 ELSE 0 END) invalid_intervals
        FROM (SELECT id, mode, start, stop FROM runs ORDER BY id DESC LIMIT 20) r
        LEFT JOIN dc_intervals d ON d.run_id = r.id
        GROUP BY r.id
        ORDER BY r.id DESC""",
    )
    clock = state.get("sim_time", now) if state.get("source") == "simulated" else now
    for r in runs:
        first, last = r.pop("first_sample"), r.pop("last_sample")
        invalid_intervals = bool(r.pop("invalid_intervals"))
        if invalid_intervals:
            r["wh"] = None
            r["seconds"] = None
            r["mean_w"] = None
        end = r["stop"] if r["stop"] is not None else clock
        if not (_finite_number(r["start"]) and r["start"] >= 0 and _finite_number(end)):
            r["elapsed_s"] = None
            r["coverage_fraction"] = None
            continue
        elapsed = float(end) - float(r["start"])
        r["elapsed_s"] = elapsed if elapsed >= 0 else None
        valid = (
            not invalid_intervals
            and elapsed > 0
            and _finite_number(first)
            and _finite_number(last)
            and _finite_number(r["seconds"])
            and _finite_number(r["mean_w"])
            and first >= r["start"] - 1e-6
            and last <= end
            and 0 < r["seconds"] <= elapsed + 1e-6
        )
        r["coverage_fraction"] = min(1, r["seconds"] / elapsed) if valid else None
    pair = runs[:2]
    comparison = {"status": "no_pair", "baseline_id": None, "optimized_id": None}
    delta = None
    if pair and pair[0]["stop"] is None:
        comparison["status"] = "in_progress"
    if len(pair) == 2 and [r["mode"] for r in pair] == ["optimized", "baseline"]:
        trial, base = pair
        comparison.update(baseline_id=base["id"], optimized_id=trial["id"])
        if all(r["stop"] is not None for r in pair):
            comparison["status"] = "insufficient_data"
            if (
                _finite_number(base["stop"])
                and _finite_number(trial["start"])
                and base["stop"] <= trial["start"]
                and all(r["coverage_fraction"] is not None for r in pair)
            ):
                comparison["status"] = "available"
                delta = (base["mean_w"] - trial["mean_w"]) * trial["seconds"] / 3600.0
    return dict(
        **totals,
        power_w=float(power_w) if current else None,
        meter_ts=float(meter_ts) if _finite_number(meter_ts) else None,
        runs=runs,
        comparison=comparison,
        comparison_wh=delta,
    )


def snapshot(db, state):
    now = time.time()
    room = public_room(state)
    active = state.get("incident")
    nodes = {k: reading(state, k, now) for k in FIELDS}
    # Historical snapshots can predate the current readiness and calibration rules.
    a, b = (state["nodes"].get(k, {}) for k in (N1, N2))
    complete = (
        all(n["status"] == "reporting" for n in nodes.values())
        and all(a.get(k) is not None for k in ("mq135", "temp_c", "rh_pct", "flame"))
        and b.get("sound_rms") is not None
        and all(
            k in state["base"] or k + "_base" in sample
            for k, sample in (("mq135", a), ("sound_rms", b))
        )
    )
    if not complete:
        room["score"] = None
        if room["hazard_state"] in ("OPTIMAL", "DEGRADED_AIR"):
            room["hazard_state"] = "PARTIAL"
    return {
        "room": "Room A",
        "source": state["source"],
        "server_time": now,
        "scenario": state.get("scenario") if state["source"] == "simulated" else None,
        "wan_drill": bool(state.get("offline")),
        "hazard": room["hazard_state"],
        "score": room["score"],
        "penalties": room.get("penalties") if room["score"] is not None else None,
        "nodes": nodes,
        "energy": energy(db, state, now),
        "controls": room["cmd"],
        "active_id": active["capsule"]["patient_id"] if active else None,
        "acknowledged_at": active.get("ack_at") if active else None,
        "flags": [
            f
            for f in active["capsule"]["red_flags"]
            if f in ("MANUAL_SOS", "PANIC_BUTTON", "ACTIVE_FLAME", "SMOKE_GAS_EXPOSURE")
        ]
        if active
        else [],
        "incidents": incident_archive.list_incidents(db),
    }
