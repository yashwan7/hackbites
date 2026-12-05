"""Deterministic triage: picks hospital, blood bank and responders for one SOS.

Pure functions only (no I/O), so every decision can be unit-tested and explained to judges.
The language model never changes these decisions; it only writes the briefing.
"""
import math

CITY_SPEED_KMH = 25.0   # average emergency-vehicle speed in city traffic (assumption, state it)
O_NEG_MIN_UNITS = 4     # universal-donor units wanted for burns / severe trauma

RESPONDERS_FOR = {
    "fire": ("fire", "ambulance"),
    "gas": ("fire", "ambulance"),
    "overload": ("fire",),
    "distress": ("ambulance", "police"),
}


def haversine_km(lat1, lon1, lat2, lon2) -> float:
    r = 6371.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp, dl = p2 - p1, math.radians(lon2 - lon1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * r * math.asin(math.sqrt(a))


def eta_min(km: float) -> int:
    return max(1, math.ceil(km / CITY_SPEED_KMH * 60))


def _with_eta(item, lat, lon):
    km = haversine_km(lat, lon, item["lat"], item["lon"])
    return {**item, "km": round(km, 2), "eta_min": eta_min(km)}


def choose_hospital(sos: dict, hospitals: list) -> dict:
    lat, lon, sev, hazard = sos["lat"], sos["lon"], int(sos["severity"]), sos["hazard"]
    pool = [_with_eta(h, lat, lon) for h in hospitals]
    reasons, relaxed = [], []

    candidates = pool
    if sev >= 3:
        with_icu = [h for h in candidates if h["icu_free"] >= 1]
        if with_icu:
            candidates = with_icu
            reasons.append("severity 3: only hospitals with a free ICU bed")
        else:
            relaxed.append("no free ICU bed anywhere")
    if hazard == "fire":
        burns = [h for h in candidates if h.get("burns_unit")]
        if burns:
            candidates = burns
            reasons.append("fire: hospitals with a burns unit preferred")
        else:
            relaxed.append("no burns unit available")
    if not candidates:
        return {"chosen": None, "alternatives": [], "reasons": ["no hospital in registry"], "relaxed": relaxed}

    def rank(h):
        return (h["eta_min"] - 2 * min(h["icu_free"], 5), h["eta_min"])

    ordered = sorted(candidates, key=rank)
    reasons.append(f"ranked by ETA minus 2 x free ICU beds (capped at 5); {ordered[0]['name']} scored best")
    return {"chosen": ordered[0], "alternatives": ordered[1:3], "reasons": reasons, "relaxed": relaxed}


def choose_blood_bank(sos: dict, banks: list):
    lat, lon = sos["lat"], sos["lon"]
    pool = sorted((_with_eta(b, lat, lon) for b in banks), key=lambda b: b["km"])
    if sos["hazard"] == "fire" or int(sos["severity"]) >= 3:
        for b in pool:
            if b["units"].get("O-", 0) >= O_NEG_MIN_UNITS:
                return {**b, "reason": f"nearest with at least {O_NEG_MIN_UNITS} units of O- (universal donor)"}
    for b in pool:
        if sum(b["units"].values()) > 0:
            return {**b, "reason": "nearest blood bank with stock"}
    return None


def choose_responders(sos: dict, responders: list) -> list:
    lat, lon = sos["lat"], sos["lon"]
    picked = []
    for kind in RESPONDERS_FOR.get(sos["hazard"], ("ambulance",)):
        free = [_with_eta(r, lat, lon) for r in responders if r["type"] == kind and r["status"] == "available"]
        if free:
            picked.append(min(free, key=lambda r: r["km"]))
        else:
            picked.append({"id": None, "type": kind, "status": "none available"})
    return picked


def triage(sos: dict, registry: dict) -> dict:
    hosp = choose_hospital(sos, registry["hospitals"])
    bank = choose_blood_bank(sos, registry["blood_banks"])
    resp = choose_responders(sos, registry["responders"])
    etas = [r["eta_min"] for r in resp if r.get("eta_min")]
    return {
        "hospital": hosp,
        "blood_bank": bank,
        "responders": resp,
        "first_on_scene_min": min(etas) if etas else None,
    }
