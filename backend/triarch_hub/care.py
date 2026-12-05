"""Casualty registry, harm-ranked triage queue, golden-hour clock and handoff packets.

Decision support only. Triage uses the REsq-mesh prototype harm-priority rule
(``merge_engine.prompt_engine.calculate_clinical_metrics``) with every contribution
exposed as a reason. Unmeasured vitals stay ``None``; nothing is defaulted. No
diagnosis, treatment or external transmission happens here.
"""

import json
import time
import uuid

from backend.merge_engine.models import CaseCapsule, Vitals
from backend.merge_engine.prompt_engine import calculate_clinical_metrics

from .database import append, rows

GOLDEN_HOUR_S = 3600
STATUSES = ("waiting", "in_care", "handed_off", "closed")
VITAL_KEYS = ("heart_rate", "spo2", "systolic_bp", "respiratory_rate", "temperature")
SEVERE_FLAGS = ("pneumothorax", "hemorrhage", "unresponsive", "cardiac", "stroke", "shock")


def _reasons(v, flags):
    """Mirror of calculate_clinical_metrics, rule by rule, for display."""
    out = []
    hr, sp, bp, rr = (v.get(k) for k in ("heart_rate", "spo2", "systolic_bp", "respiratory_rate"))
    if hr:
        if hr > 135 or hr < 45:
            out.append(("Heart rate %g bpm (<45 or >135)" % hr, 2.5))
        elif hr > 110 or hr < 55:
            out.append(("Heart rate %g bpm (<55 or >110)" % hr, 1.5))
    if sp:
        if sp < 85:
            out.append(("SpO₂ %g%% (<85)" % sp, 3.5))
        elif sp < 92:
            out.append(("SpO₂ %g%% (<92)" % sp, 2.0))
        elif sp < 95:
            out.append(("SpO₂ %g%% (<95)" % sp, 1.0))
    if bp:
        if bp < 80 or bp > 190:
            out.append(("Systolic %g mmHg (<80 or >190)" % bp, 3.0))
        elif bp < 95 or bp > 160:
            out.append(("Systolic %g mmHg (<95 or >160)" % bp, 1.5))
    if rr:
        if rr > 32 or rr < 8:
            out.append(("Resp. rate %g/min (<8 or >32)" % rr, 2.5))
        elif rr > 24 or rr < 10:
            out.append(("Resp. rate %g/min (<10 or >24)" % rr, 1.2))
    if v.get("fall_detected"):
        out.append(("Fall reported", 1.8))
    for f in flags:
        out.append(("Red flag: " + f.replace("_", " "), 3.0 if any(t in f.lower() for t in SEVERE_FLAGS) else 1.5))
    return out


def triage(vitals, flags, time_to_help_h):
    """Severity, priority and colour band with reasons. ``None`` vitals stay unmeasured."""
    measured = {k: vitals.get(k) for k in VITAL_KEYS if vitals.get(k) is not None}
    if not measured and not flags and not vitals.get("fall_detected"):
        return {"band": "UNASSESSED", "level": "Needs assessment", "severity": None, "priority": None,
                "reasons": [], "time_to_help_h": time_to_help_h, "rule": "REsq-mesh harm priority (prototype)"}
    # The legacy model defaults missing vitals to normal values; pass explicit Nones instead.
    capsule = CaseCapsule(
        patient_id="X",
        time_to_help=time_to_help_h,
        vitals=Vitals(**{k: vitals.get(k) for k in VITAL_KEYS}, fall_detected=bool(vitals.get("fall_detected"))),
        red_flags=list(flags),
    )
    m = calculate_clinical_metrics(capsule)
    band = "RED" if m["severity"] >= 6 else "YELLOW" if m["severity"] >= 4 else "GREEN"
    return {
        "band": band,
        "level": {"RED": "Immediate", "YELLOW": "Delayed", "GREEN": "Minimal"}[band],
        "severity": m["severity"],
        "time_sensitivity": m["time_sensitivity"],
        "priority": m["priority_score"],
        "reasons": [{"text": t, "points": p} for t, p in _reasons(measured | {"fall_detected": vitals.get("fall_detected")}, flags)],
        "time_to_help_h": m["time_to_help"],
        "rule": "REsq-mesh harm priority (prototype)",
    }


def _row(r):
    d = dict(r)
    d["vitals"] = json.loads(d.pop("vitals_json"))
    d["red_flags"] = json.loads(d.pop("red_flags_json"))
    return d


def create(db, label, source, now, *, incident_id=None, lat=None, lng=None, onset_at=None, blood_group=None, red_flags=(), vitals=None, notes=None):
    cid = "CAS-" + uuid.uuid4().hex[:8]
    vitals = {k: v for k, v in (vitals or {}).items() if v is not None}
    db.execute(
        "INSERT INTO casualties(id,label,source,incident_id,created_at,onset_at,lat,lng,status,vitals_json,vitals_at,vitals_by,red_flags_json,blood_group,notes)"
        " VALUES(?,?,?,?,?,?,?,?,'waiting',?,?,?,?,?,?)",
        (cid, label, source, incident_id, now, onset_at or now, lat, lng, json.dumps(vitals),
         now if vitals else None, ("drill fixture" if source == "drill" else "staff") if vitals else None,
         json.dumps(list(red_flags)), blood_group, notes),
    )
    append(db, "casualty_registered", {"id": cid, "label": label, "source": source, "incident": incident_id})
    return cid


def get(db, cid):
    r = db.execute("SELECT * FROM casualties WHERE id=?", (cid,)).fetchone()
    return _row(r) if r else None


def record_vitals(db, cid, vitals, now, by="staff (local console)"):
    c = get(db, cid)
    if not c:
        return None
    merged = {**c["vitals"], **{k: v for k, v in vitals.items() if v is not None}}
    db.execute("UPDATE casualties SET vitals_json=?,vitals_at=?,vitals_by=? WHERE id=?", (json.dumps(merged), now, by, cid))
    append(db, "casualty_vitals", {"id": cid, "vitals": vitals, "by": by})
    return get(db, cid)


def set_status(db, cid, status):
    if status not in STATUSES or not get(db, cid):
        return None
    db.execute("UPDATE casualties SET status=? WHERE id=?", (status, cid))
    append(db, "casualty_status", {"id": cid, "status": status})
    return get(db, cid)


def latest_handoff(db, cid):
    r = db.execute("SELECT * FROM handoffs WHERE casualty_id=? ORDER BY prepared_at DESC LIMIT 1", (cid,)).fetchone()
    if not r:
        return None
    d = dict(r)
    d["packet"] = json.loads(d.pop("packet_json"))
    return d


def queue(db, now, nearest_eta_min, active_incident=None):
    tth = max(0.1, (nearest_eta_min or 6) / 60) if nearest_eta_min is not None else 0.5
    items = []
    for c in (_row(r) for r in db.execute("SELECT * FROM casualties WHERE status!='closed' ORDER BY created_at")):
        c["triage"] = triage(c["vitals"], c["red_flags"], tth)
        c["golden_hour_remaining_s"] = c["onset_at"] + GOLDEN_HOUR_S - now
        c["handoff"] = latest_handoff(db, c["id"])
        items.append(c)
    linked = {c["incident_id"] for c in items if c["incident_id"]}
    if active_incident and active_incident["id"] not in linked:
        items.append({
            "id": None, "label": "Room A · open SOS (not yet assessed)", "source": "sos", "incident_id": active_incident["id"],
            "created_at": active_incident["opened_at"], "onset_at": active_incident["opened_at"], "status": "waiting",
            "vitals": {}, "red_flags": [], "blood_group": active_incident.get("blood_group"),
            "lat": active_incident.get("lat"), "lng": active_incident.get("lng"),
            "triage": triage({}, [], tth), "golden_hour_remaining_s": active_incident["opened_at"] + GOLDEN_HOUR_S - now,
            "handoff": None, "virtual": True,
        })
    order = {"RED": 0, "UNASSESSED": 1, "YELLOW": 2, "GREEN": 3}
    # Priority saturates at 99.9 when care is minutes away, so severity breaks ties.
    items.sort(key=lambda c: (c["status"] == "handed_off", order[c["triage"]["band"]], -(c["triage"]["priority"] or 0),
                              -(c["triage"]["severity"] or 0), c["onset_at"]))
    return {"time_to_help_h": tth, "items": items}


def prepare_handoff(db, cid, hospital, distance_km, eta_min, now, mode):
    c = get(db, cid)
    if not c:
        return None
    t = triage(c["vitals"], c["red_flags"], max(0.1, eta_min / 60))
    packet = {
        "schema": "triarch-handoff/1",
        "mode": mode,
        "casualty": {k: c[k] for k in ("id", "label", "source", "incident_id", "blood_group", "red_flags", "notes")},
        "vitals": {"values": c["vitals"], "recorded_at": c["vitals_at"], "recorded_by": c["vitals_by"]},
        "triage": t,
        "golden_hour": {"onset_at": c["onset_at"], "elapsed_s": now - c["onset_at"], "remaining_s": c["onset_at"] + GOLDEN_HOUR_S - now},
        "destination": {"id": hospital["id"], "name": hospital["name"], "phone": hospital.get("phone"),
                        "distance_km": distance_km, "eta_min_est": eta_min, "basis": "straight line at 25 km/h"},
        "prepared_at": now,
        "notice": "Local decision-support summary. Not a diagnosis. Not transmitted to the hospital by this system.",
    }
    hid = "HND-" + uuid.uuid4().hex[:8]
    digest = append(db, "handoff_prepared", {"id": hid, "packet": packet})
    db.execute(
        "INSERT INTO handoffs(id,casualty_id,hospital_id,hospital_name,prepared_at,received_at,packet_json,record_hash) VALUES(?,?,?,?,?,NULL,?,?)",
        (hid, cid, hospital["id"], hospital["name"], now, json.dumps(packet), digest),
    )
    db.execute("UPDATE casualties SET status='handed_off' WHERE id=?", (cid,))
    return {"id": hid, "record_hash": digest, "packet": packet}


def confirm_received(db, hid, now):
    r = db.execute("SELECT received_at FROM handoffs WHERE id=?", (hid,)).fetchone()
    if not r:
        return None
    if r[0] is None:
        db.execute("UPDATE handoffs SET received_at=? WHERE id=?", (now, hid))
        append(db, "handoff_received", {"id": hid})
    return dict(db.execute("SELECT id,casualty_id,hospital_name,prepared_at,received_at,record_hash FROM handoffs WHERE id=?", (hid,)).fetchone())


# Deterministic, clearly fictional drill casualties (simulation database only).
DRILL = [
    ("Drill casualty 1 · smoke inhalation", 22, {"heart_rate": 118, "spo2": 89, "systolic_bp": 104, "respiratory_rate": 28, "temperature": 37.4}, ["smoke_inhalation"], "O+"),
    ("Drill casualty 2 · forearm burn", 14, {"heart_rate": 102, "spo2": 96, "systolic_bp": 132, "respiratory_rate": 20}, ["burn_partial_thickness"], "B+"),
    ("Drill casualty 3 · fall in corridor", 41, {"heart_rate": 64, "spo2": 97, "systolic_bp": 148, "respiratory_rate": 16, "fall_detected": True}, [], "A-"),
    ("Drill casualty 4 · bleeding leg wound", 9, {"heart_rate": 138, "spo2": 93, "systolic_bp": 86, "respiratory_rate": 26}, ["hemorrhage"], "O-"),
    ("Drill casualty 5 · minor cut", 5, {"heart_rate": 84, "spo2": 99, "systolic_bp": 122, "respiratory_rate": 14}, [], None),
]


def seed_drill(db, now, lat, lng):
    if db.execute("SELECT 1 FROM casualties LIMIT 1").fetchone():
        return False
    for i, (label, minutes, vitals, flags, group) in enumerate(DRILL):
        create(db, label, "drill", now - minutes * 60, onset_at=now - minutes * 60, lat=lat + (i - 2) * 0.0004,
               lng=lng + ((i % 3) - 1) * 0.0005, blood_group=group, red_flags=flags, vitals=vitals,
               notes="Fictional drill fixture. Not a real person.")
    return True


def summary(db):
    counts = dict(db.execute("SELECT count(*) FILTER(WHERE status!='closed') open, count(*) FILTER(WHERE status='handed_off') handed_off FROM casualties").fetchone())
    counts["handoffs_received"] = db.execute("SELECT count(*) FROM handoffs WHERE received_at IS NOT NULL").fetchone()[0]
    counts["recent_handoffs"] = rows(db, "SELECT id,casualty_id,hospital_name,prepared_at,received_at,record_hash FROM handoffs ORDER BY prepared_at DESC LIMIT 10")
    return counts
