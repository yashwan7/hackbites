import time
import uuid

from fastapi import HTTPException

from backend.merge_engine.capsule_security import sign_capsule, verify_capsule
from backend.merge_engine.dispatch_engine import (
    DispatchCoordinator,
    dispatch_coordinator,
)
from backend.merge_engine.engine import merge_engine
from backend.merge_engine.models import CaseCapsule, Vitals

from . import incident_archive
from .breathenet_engine import ANCHOR, CRITICAL, public_room
from .database import append

drill_dispatch = DispatchCoordinator()


def coordinator(demo):
    return drill_dispatch if demo else dispatch_coordinator


def publish(s):
    incident = s["incident"]
    if not incident:
        return
    cap = CaseCapsule(**incident["capsule"])
    if not verify_capsule(cap.model_dump())[1]:
        raise RuntimeError(
            "Open SOS signature mismatch. Restore the original gateway key and database together."
        )
    demo = s["source"] == "simulated"
    if not demo:
        merge_engine.ingest_capsule(cap)
    dispatch = coordinator(demo)
    if dispatch.active_emergency["patient_id"] != cap.patient_id:
        dispatch.reset_demo()
        dispatch.active_emergency.update(
            emergency_id=cap.patient_id,
            patient_name=cap.patient_name,
            created_at=cap.timestamp,
        )
        dispatch.set_incident_location(
            cap.gps.lat, cap.gps.lng, cap.patient_name, cap.patient_id
        )


def sign(db, s):
    incident = s["incident"]
    cap = incident["capsule"]
    cap["sequence_id"] += 1
    incident["capsule"] = sign_capsule(cap)
    record_hash = append(
        db,
        "sos",
        incident["capsule"],
        sig=incident["capsule"]["hmac_signature"],
        ok=True,
    )
    incident_archive.record_capsule(db, incident, record_hash)


def attach(db, s, badge):
    inc = s["incident"]
    inc.update(blood_group=badge["blood_group"], allergies=badge["allergies"])
    cap = inc["capsule"]
    cap["red_flags"] = [
        f
        for f in cap["red_flags"]
        if not f.startswith(("BADGE_GROUP=", "REPORTED_ALLERGIES="))
    ]
    cap["red_flags"] += [
        "BADGE_GROUP=" + badge["blood_group"],
        "REPORTED_ALLERGIES=" + badge["allergies"],
    ]
    sign(db, s)


def trigger(db, s, flag):
    if s["incident"]:
        flags = s["incident"]["capsule"]["red_flags"]
        if flag not in flags:
            flags.append(flag)
            sign(db, s)
        return
    loc = s.get("location", ANCHOR)
    # Explicit unknown vitals avoid manufacturing patient observations.
    vitals = Vitals(**{k: None for k in Vitals.model_fields if k != "fall_detected"})
    cap = CaseCapsule(
        patient_id="SOS-" + uuid.uuid4().hex[:10],
        patient_name="Room A · " + flag.replace("_", " ").title(),
        gps={"lat": loc["lat"], "lng": loc["lng"], "altitude": None},
        vitals=vitals,
        red_flags=[flag],
        triage_color="RED",
        sequence_id=0,
    )
    s["incident"] = {
        "capsule": cap.model_dump(),
        "source": s["source"],
        "ack_at": None,
        "blood_group": None,
        "allergies": None,
        "fix": loc["gps_fix"],
    }
    if s["source"] != "simulated":
        s["cmd"]["hold"] = True
    badge = s.get("badge")
    if badge and badge["role"] == "RESIDENT" and time.time() - badge["ts"] < 120:
        attach(db, s, badge)
    else:
        sign(db, s)


def respond(db, s, resolve, via):
    inc = s.get("incident")
    if not inc:
        raise HTTPException(409, "No open SOS")
    now = time.time()
    if resolve:
        if inc.get("ack_at") is None:
            raise HTTPException(409, "Acknowledge this incident before resolving it.")
        if s["hazard_state"] in CRITICAL:
            raise HTTPException(409, "Critical readings are still present.")
        flags = inc["capsule"]["red_flags"]
        environmental = any(f in ("ACTIVE_FLAME", "SMOKE_GAS_EXPOSURE") for f in flags)
        if environmental and public_room(s)["hazard_state"] not in (
            "OPTIMAL",
            "DEGRADED_AIR",
        ):
            raise HTTPException(
                409, "Wait for fresh room readings before resolving this alert."
            )
        incident_archive.record_transition(db, inc, "resolved", now)
        s["closed_id"] = inc["capsule"]["patient_id"]
        s.pop("assigned", None)
        s["incident"] = None
        s["critical"] = 0
        action = "ALARM_RESET"
    else:
        if inc.get("ack_at") is not None:
            raise HTTPException(
                409, "Already acknowledged. Resolve separately after checking the room."
            )
        inc.update(ack_at=now, response_time_s=now - inc["capsule"]["timestamp"])
        incident_archive.record_transition(db, inc, "acknowledged", now)
        action = "ALARM_ACK"
    append(db, action, {"via": via, "incident": inc["capsule"]["patient_id"]})
    return action


def scan(db, s, uid, reset=False):
    uid = uid.upper()
    row = db.execute(
        "SELECT * FROM rfid_badges WHERE uid=? AND room_id=?", (uid, "A")
    ).fetchone()
    if not row:
        raise HTTPException(404, "Unknown badge. Enrol it on the gateway.")
    now = time.time()
    badge = dict(row, ts=now)
    inc = s["incident"]
    delay = None
    if badge["role"] == "RESIDENT":
        action = "SOS_ATTACH" if inc else "PENDING_SOS"
        if inc:
            attach(db, s, badge)
    else:
        action = respond(db, s, reset, "badge")
        delay = inc.get("response_time_s")
    s["badge"] = dict(badge, action=action)
    db.execute(
        "INSERT INTO rfid_logs VALUES(NULL,?,?,?,?,?,?)",
        (now, uid, badge["role"], action, delay, 1),
    )
    if badge["role"] == "RESIDENT":
        append(db, action, {"role": badge["role"], "response_time_s": delay})
