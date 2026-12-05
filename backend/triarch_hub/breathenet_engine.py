"""One room. Count independent samples, never HTTP retries or dashboard refreshes."""

import os
import time

N1, N2 = "node_breathe_1", "node_breathe_2"
CRITICAL = {"CRITICAL_FIRE", "CRITICAL_GAS"}
ANCHOR = {
    "lat": float(os.getenv("BUILDING_LAT", "12.92727")),
    "lng": float(os.getenv("BUILDING_LNG", "77.52622")),
    "gps_fix": "CACHED_ANCHOR",
}


def score_room(p, base):
    air, voc, sound = [
        max(0, (p.get(k) or 0) - base.get(k, p.get(k + "_base", 0)))
        for k in ("mq135", "mq3", "sound_rms")
    ]
    t, h = p.get("temp_c"), p.get("rh_pct")
    thermal = (
        max(0, abs((25 if t is None else t) - 25) - 4) * 1.5
        + max(0, (h or 0) - 70) * 0.4
    )
    penalties = {
        "air": min(45, air * 45 / 400),
        "voc": min(25, voc * 25 / 350),
        "thermal": min(15, thermal),
        "sound": min(15, sound / 20),
    }
    score = max(0, 100 - sum(penalties.values()))
    if p.get("flame"):
        score, hazard = min(10, score), "CRITICAL_FIRE"
    elif score < 35 or air > 600 or voc > 500:
        hazard = "CRITICAL_GAS"
    else:
        hazard = "DEGRADED_AIR" if score < 70 else "OPTIMAL"
    return round(score, 2), hazard, penalties


def fresh(s, entry, now=None):
    return (
        s["source"] == "simulated"
        or abs((time.time() if now is None else now) - entry["ts"]) <= 20
    )


def evaluate(s, node, p, ts):
    s["nodes"][node] = dict(ts=ts, **p)
    samples = {k: v for k, v in s["nodes"].items() if abs(ts - v["ts"]) <= 15}
    data = {k: v for sample in samples.values() for k, v in sample.items()}
    # A raw gas count without a reference is not evidence of excess exposure.
    calibrated = dict(data)
    for channel in ("mq135", "mq3", "sound_rms"):
        if channel not in s["base"] and channel + "_base" not in data:
            calibrated.pop(channel, None)
    score, hazard, penalties = score_room(calibrated, s["base"])
    ready = (
        len(samples) == 2
        and all(v.get("ready", True) for v in samples.values())
        and data.get("temp_c") is not None
        and data.get("rh_pct") is not None
        and data.get("flame") is not None
        and "sound_rms" in calibrated
        and "mq135" in calibrated
    )
    if not ready and hazard not in CRITICAL:
        score, hazard = (
            None,
            "CALIBRATING"
            if any(not v.get("ready", True) for v in samples.values())
            else "PARTIAL",
        )
    s.update(
        score=score,
        hazard_state=hazard,
        penalties=penalties,
        location={k: data.get(k, v) for k, v in ANCHOR.items()},
    )
    cmd = s["cmd"]
    # Two samples from the implicated sensor, not the other node echoing its old value.
    voc_spike = (
        calibrated.get("mq3", 0) - s["base"].get("mq3", data.get("mq3_base", 0)) > 500
    )
    cause = (
        N1
        if hazard == "CRITICAL_FIRE" or (not voc_spike and penalties["air"] >= 45)
        else N2
    )
    if hazard not in CRITICAL:
        s["critical"] = 0
    elif node == cause:
        s["critical"] = 1 + (
            s["critical"]
            if 0 < ts - s.get("last_critical", -100) <= 12 and s.get("cause") == cause
            else 0
        )
        s.update(last_critical=ts, cause=cause)
    if score is None or score < 78 or hazard in CRITICAL:
        s["clear"] = 0
    elif node == N2 and ts - s.get("last_clear", -100) >= 4:
        s["clear"] = 1 + (s["clear"] if ts - s.get("last_clear", -100) <= 12 else 0)
        s["last_clear"] = ts
    drill = s["source"] == "simulated"
    cmd["hold"] = not drill and (
        not ready
        or hazard in CRITICAL
        or not fresh(s, s["nodes"][node])
        or bool(s["incident"])
    )
    if not cmd["hold"] and cmd["auto_mode"]:
        if hazard != "OPTIMAL":
            cmd.update(fan_relay=1, servo_angle=90)
        else:
            if s["clear"] >= 3:
                cmd["fan_relay"] = 0
            if data.get("ldr_pct", 0) >= 60:
                cmd["servo_angle"] = 90
            elif data.get("ldr_pct", 100) < 30:
                cmd["servo_angle"] = 0
    return (
        "PANIC_BUTTON"
        if p.get("sos")
        else ("ACTIVE_FLAME" if hazard == "CRITICAL_FIRE" else "SMOKE_GAS_EXPOSURE")
        if s["critical"] >= 2
        else None
    )


def public_room(s):
    result = {**s, "location": s.get("location", ANCHOR)}
    if s["nodes"] and not all(fresh(s, v) for v in s["nodes"].values()):
        active = any(fresh(s, v) for v in s["nodes"].values())
        if not (active and s["hazard_state"] in CRITICAL):
            result.update(score=None, hazard_state="STALE")
        result["cmd"] = {**s["cmd"], "hold": True}
    # Physical commands stay inhibited until the hardware and command path are validated.
    if s["source"] != "simulated":
        result["cmd"] = {**result["cmd"], "hold": True}
    return result
