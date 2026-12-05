import hmac
import json
import os
import re
import time
from copy import deepcopy
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, Response, UploadFile
from pydantic import AliasChoices, BaseModel, ConfigDict, Field, ValidationError

from backend.merge_engine.blood_bank_engine import get_blood_bank_state
from backend.merge_engine.engine import merge_engine
from backend.merge_engine.models import CaseCapsule
from backend.merge_engine.prompt_engine import calculate_clinical_metrics
from backend.merge_engine.sarvam_client import (
    SarvamError,
    sarvam_speak,
    sarvam_translate,
)

from . import care, carbon, copilot, incident_archive, incidents, lang, linkhealth, reports, resources, station
from .breathenet_engine import CRITICAL, N1, N2, evaluate, fresh, public_room
from .database import append, rows, session, verify
from .security import canonical_json, compute_hmac

router = APIRouter(prefix="/api")


class Model(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)


class Packet(Model):
    node: Literal["node_breathe_1", "node_breathe_2"]
    seq: int = Field(ge=0, lt=2**63, strict=True)
    ts: float = Field(ge=0, lt=1e11)
    payload: dict
    sig: str = Field(
        max_length=128,
        validation_alias=AliasChoices("sig", "signature", "hmac_signature"),
    )


ADC = Annotated[float, Field(ge=0, le=4095)]


class Common(Model):
    ready: bool = True
    queue: int = Field(0, ge=0, le=200)
    sos: bool | None = None
    # Optional link observations and identity (docs/SENSOR_CONTRACT.md). Absent means unknown.
    rssi_dbm: int | None = Field(None, ge=-127, le=0)
    rtt_ms: float | None = Field(None, ge=0, le=60000)
    tx_attempts: int | None = Field(None, ge=0, lt=2**53)
    tx_fail_streak: int | None = Field(None, ge=0, le=100000)
    period_ms: int | None = Field(None, ge=100, le=600000)
    fw: str | None = Field(None, min_length=1, max_length=32)
    schema_version: int | None = Field(None, ge=1, le=99)


class Air(Common):
    mq135: ADC
    mq135_base: ADC | None = None
    temp_c: float | None = Field(None, ge=-50, le=100)
    rh_pct: float | None = Field(None, ge=0, le=100)
    flame: bool | None = None
    ldr_pct: float | None = Field(None, ge=0, le=100)
    servo_actual: int | None = Field(None, ge=0, le=90)
    uid: str | None = Field(None, max_length=32)


class Load(Common):
    # Context and maintenance channels do not enter the room score.
    motion: bool | None = None
    obstacle: bool | None = None
    distance_cm: float | None = Field(None, ge=0)
    water_detected: bool | None = None
    water_raw: ADC | None = None
    soil_raw: ADC | None = None
    soil_pct: float | None = Field(None, ge=0, le=100)
    mq7_raw: ADC | None = None
    mq3: ADC | None = None
    mq3_base: ADC = 0
    sound_rms: ADC | None = None
    sound_rms_base: ADC | None = None
    current_a: float | None = Field(None, ge=0, le=100)
    voltage_v: float | None = Field(None, gt=0, le=250)
    dc: bool = False
    meter_ok: bool = False
    fan_actual: bool | None = None
    relay_state: bool | None = None
    lat: float | None = Field(None, ge=-90, le=90)
    lng: float | None = Field(None, ge=-180, le=180)
    gps_fix: Literal["GPS", "CACHED_ANCHOR"] = "CACHED_ANCHOR"


class Batch(Model):
    packets: list[Packet] = Field(min_length=1, max_length=200)


class Control(Model):
    fan_relay: Literal[0, 1] | None = None
    servo_angle: int | None = Field(None, ge=0, le=90)
    auto_mode: bool = False


class Scan(Model):
    uid: str = Field(min_length=1, max_length=32)
    reset: bool = False


class Scenario(Model):
    scenario: Literal["NORMAL", "SMOKE", "ALCOHOL", "FIRE", "STALE_AIR", "RECOVERY", "WEAK_LINK"]


class Sale(Model):
    credits: float = Field(gt=0)
    buyer: str = Field(min_length=1, max_length=100)
    action: Literal["SELL", "RETIRE"]


class Run(Model):
    mode: Literal["baseline", "optimized"] = Field(
        validation_alias=AliasChoices("mode", "run_type")
    )


class Ask(Model):
    question: str = Field(min_length=1, max_length=500)
    domain: Literal["ALL", "AIR", "CARBON", "EMERGENCY"] = "ALL"


class Toggle(Model):
    offline: bool


class Assign(Model):
    ambulance_id: str


class Delay(Model):
    hours: float = Field(gt=0, le=168)


def key(node, demo):
    return (
        "isolated-drill-" + node if demo else os.getenv("TRIARCH_KEY_" + node[-1], "")
    )


def devices(db, demo):
    found = {r["node"]: r for r in rows(db, "SELECT * FROM devices")}
    result = []
    for node in (N1, N2):
        row = found.get(
            node, {"node": node, "last_seq": None, "last_seen": None, "sig_failures": 0}
        )
        row["status"] = (
            "SIMULATED"
            if demo and row["last_seen"]
            else "ONLINE"
            if time.time() - (row["last_seen"] or 0) < 20
            else "OFFLINE"
        )
        result.append(row)
    return result


def audit(db, s):
    stats = dict(
        db.execute(
            "SELECT count(*) FILTER(WHERE sig_ok=1) verified,count(*) FILTER(WHERE sig_ok=0) rejected FROM readings"
        ).fetchone()
    )
    return dict(**verify(db, s), **stats)


def accept(db, s, packet):
    node, seq, ts, p, sig = (
        packet.node,
        packet.seq,
        packet.ts,
        packet.payload,
        packet.sig,
    )
    secret = key(node, s["source"] == "simulated")
    if not secret:
        return 503, "Node key not provisioned"
    db.execute("INSERT OR IGNORE INTO devices(node) VALUES(?)", (node,))
    try:
        valid = sig.isascii() and hmac.compare_digest(
            compute_hmac(secret, node, seq, ts, p), sig
        )
    except ValueError:
        return 422, "Non-finite payload"
    if not valid:
        append(db, "bad_signature", p, node, seq, ts, sig, False)
        db.execute(
            "UPDATE devices SET sig_failures=sig_failures+1 WHERE node=?", (node,)
        )
        return 401, "Invalid signature"
    if (
        seq
        <= db.execute("SELECT last_seq FROM devices WHERE node=?", (node,)).fetchone()[
            0
        ]
    ):
        append(db, "replay", {"node": node, "seq": seq})
        return 409, "Sequence already processed"
    try:
        data = (
            (Air if node == N1 else Load)
            .model_validate(p)
            .model_dump(exclude_none=True)
        )
    except ValidationError as e:
        return 422, str(e)
    signals = set(station.FIELDS[N2]) - {"sos"} | {"mq3", "current_a", "lat", "lng"}
    if (
        node == N2
        and data["ready"]
        and not data.get("sos")
        and not signals.intersection(data)
    ):
        return 422, "Send a reading, SOS or explicit unready status"
    if node == N2 and ("lat" in data) != ("lng" in data):
        return 422, "Send coordinates together"
    if data.get("gps_fix") == "GPS" and "lat" not in data:
        return 422, "GPS fix requires coordinates"
    if s["source"] != "simulated" and ts > time.time() + 30:
        return 422, "Synchronise the node clock before sending future samples"
    if ts < s["nodes"].get(node, {}).get("ts", 0):
        return 409, "Older sample timestamp"
    append(db, "sample", p, node, seq, ts, sig, True)
    # Simulated packets carry simulated receipt time; hardware uses the gateway clock.
    # Only fields the node actually sent; model defaults (e.g. queue=0) are not observations.
    sent = {k: v for k, v in data.items() if k in p}
    linkhealth.record(db, node, seq, ts, ts if s["source"] == "simulated" else time.time(), sent)
    db.execute(
        "UPDATE devices SET last_seq=?,last_seen=? WHERE node=?",
        (seq, time.time(), node),
    )
    old = s["hazard_state"]
    flag = evaluate(s, node, data, ts)
    if flag:
        incidents.trigger(db, s, flag)
    if data.get("uid"):
        try:
            incidents.scan(db, s, data["uid"])
        except HTTPException as exc:
            append(db, "badge_declined", {"reason": exc.detail})
    if node == N2:
        carbon.measure(db, s, data, ts)
    if old != s["hazard_state"]:
        append(db, "room_" + s["hazard_state"].lower(), {"score": s["score"]})
    db.execute(
        "INSERT INTO breathenet_telemetry VALUES(NULL,?,?,?,?,?,?)",
        (
            ts,
            node,
            "A",
            s["score"],
            s["hazard_state"],
            canonical_json(dict(s["nodes"], cmd=s["cmd"])),
        ),
    )
    return 201, "accepted"


async def restore():
    for demo in (False, True):
        with session(demo) as (db, state):
            incident_archive.restore_active(db, state["incident"])
        with session(demo, False) as (_, s):
            incidents.publish(s)
            if not s["incident"] and s.get("closed_id"):
                dispatch = incidents.coordinator(demo)
                dispatch.active_emergency.update(
                    status="CLOSED", patient_id=None, assigned_ambulance_id=None
                )
                dispatch.active_offers.clear()
            if s.get("assigned") and s["incident"]:
                await incidents.coordinator(demo).respond_to_offer_atomic(
                    s["incident"]["capsule"]["patient_id"], s["assigned"], "ACCEPT"
                )


async def notify(demo, old=None, previous=None):
    from backend.merge_engine.service import broadcast_ws

    with session(demo, False) as (db, s):
        room = public_room(s)
        impact = {
            **carbon.summary(db, s),
            "total_credits": carbon.wallet(db)["total_credits"],
        }
        ledger = audit(db, s)
    if s.get("closed_id") and not s["incident"]:
        dispatch = incidents.coordinator(demo)
        if dispatch.active_emergency.get("status") != "CLOSED":
            dispatch.reset_demo()
            dispatch.active_emergency.update(
                status="CLOSED", patient_id=None, assigned_ambulance_id=None
            )
            dispatch.active_offers.clear()
    if s.get("closed_id") and not demo:
        merge_engine.patient_baselines.pop(s["closed_id"], None)

    if s["incident"] and s["incident"] != previous:
        incidents.publish(s)
        await broadcast_ws("SOS_TRIGGERED", s["incident"])
    if old != s["hazard_state"] and s["hazard_state"] in CRITICAL | {"DEGRADED_AIR"}:
        await broadcast_ws("BREATHENET_ALERT", room)
    await broadcast_ws("TELEMETRY_TICK", room)
    await broadcast_ws("CARBON_UPDATE", dict(impact, source=s["source"]))
    await broadcast_ws("LEDGER_UPDATE", dict(ledger, source=s["source"]))


def room_status(db, s):
    c = carbon.summary(db, s)
    room = public_room(s)
    return dict(
        room,
        exposure_hours_avoided=c["derived_mitigation_hours"],
        power_w=c["power_w"],
        **room["cmd"],
    )


@router.get("/time")
def clock():
    return {"server_time": time.time()}


@router.post("/ingest", status_code=201)
async def ingest(packet: Packet):
    with session() as (db, s):
        old, prev = s["hazard_state"], deepcopy(s["incident"])
        code, msg = accept(db, s, packet)
        result = public_room(s)
    if code != 201:
        raise HTTPException(code, msg)
    await notify(False, old, prev)
    return {
        "status": msg,
        "cmd": result["cmd"],
        "score": result["score"],
        "hazard_state": result["hazard_state"],
        "alarm": bool(s["incident"]),
    }


def accept_batch(db, s, packets):
    # Preserve each sender's sequence, interleave independent senders by capture time.
    streams = {
        n: sorted(
            [p for p in packets if p.node == n], key=lambda p: p.seq, reverse=True
        )
        for n in (N1, N2)
    }
    results = []
    while any(streams.values()):
        p = min((v for v in streams.values() if v), key=lambda v: v[-1].ts).pop()
        code, msg = accept(db, s, p)
        results.append({"node": p.node, "seq": p.seq, "status": code, "detail": msg})
    count = sum(r["status"] == 201 for r in results)
    append(db, "batch_sync", {"accepted": count, "rejected": len(results) - count})
    return count, results


@router.post("/ingest/batch")
async def batch(
    body: Batch | Annotated[list[Packet], Field(min_length=1, max_length=200)],
):
    packets = body.packets if isinstance(body, Batch) else body
    with session() as (db, s):
        old, prev = s["hazard_state"], deepcopy(s["incident"])
        count, results = accept_batch(db, s, packets)
    await notify(False, old, prev)
    return {
        "accepted": count,
        "rejected": len(results) - count,
        "results": results,
        "cmd": public_room(s)["cmd"],
    }


@router.get("/devices")
def nodes(demo: bool = False):
    with session(demo, False) as (db, _s):
        return devices(db, demo)


@router.get("/breathenet/status")
def status(demo: bool = False):
    with session(demo, False) as (db, s):
        return room_status(db, s)


@router.post("/breathenet/control", dependencies=[Depends(lang.require_operator)])
async def control(body: Control, demo: bool = False):
    with session(demo) as (db, s):
        if not demo:
            raise HTTPException(
                409, "Physical control is held pending bench validation."
            )
        if public_room(s)["cmd"]["hold"] and not body.auto_mode:
            raise HTTPException(
                409, "Control held while readings are incomplete, stale or under alarm."
            )
        s["cmd"].update(body.model_dump(exclude_none=True))
        append(db, "control", s["cmd"])
    await notify(demo, s["hazard_state"], s["incident"])
    return s["cmd"]


@router.post("/breathenet/calibrate")
def calibrate(demo: bool = False):
    with session(demo) as (db, s):
        a, b = (s["nodes"].get(n) for n in (N1, N2))
        stable_pair = (
            a
            and b
            and all(n.get("ready", True) and fresh(s, n) for n in (a, b))
            and abs(a["ts"] - b["ts"]) <= 15
            and a.get("flame") is False
            and all(k in a for k in ("temp_c", "rh_pct", "mq135"))
            and "sound_rms" in b
        )
        if (
            not stable_pair
            or public_room(s)["hazard_state"] not in ("PARTIAL", "OPTIMAL")
            or s["incident"]
        ):
            raise HTTPException(
                409,
                "Use a stable normal room with both nodes reporting and no open alarm.",
            )
        s["base"] = {
            k: s["nodes"][node][k]
            for k, node in [("mq135", N1), ("mq3", N2), ("sound_rms", N2)]
            if k in s["nodes"][node]
        }
        append(db, "calibrated", s["base"])
        return s["base"]


@router.post("/breathenet/sos", dependencies=[Depends(lang.require_operator)])
async def sos(demo: bool = False):
    with session(demo) as (db, s):
        incidents.trigger(db, s, "MANUAL_SOS")
    await notify(demo, s["hazard_state"])
    return s["incident"]


@router.post("/breathenet/rfid-scan")
async def badge(body: Scan, demo: bool = False):
    with session(demo) as (db, s):
        incidents.scan(db, s, body.uid, body.reset)
        if not s["incident"]:
            s.pop("assigned", None)
    await notify(demo, s["hazard_state"])
    return s["badge"]


def simulate(db, s, scenario, cycles, buffer=None):
    s["scenario"] = scenario
    for _ in range(cycles):
        ts = s.get("sim_time", int(time.time()) - 305) + 5
        s["sim_time"] = ts
        step = s.get("step", 0) + 1
        s["step"] = step
        cmd = s["cmd"]
        air = {
            "mq135": {"SMOKE": 890, "STALE_AIR": 520, "RECOVERY": 480}.get(
                scenario, 185 + step % 12
            ),
            "mq135_base": 180,
            "temp_c": 27.4,
            "rh_pct": 58,
            "flame": scenario == "FIRE",
            "ldr_pct": 68,
            "servo_actual": cmd["servo_angle"],
        }
        weak = scenario == "WEAK_LINK"
        link = s.setdefault("link", {})
        load = {
            "mq7_raw": 410 + step % 6,
            "relay_state": bool(cmd["fan_relay"]),
            "mq3": 830 if scenario == "ALCOHOL" else 131 + step % 8,
            "mq3_base": 125,
            "sound_rms": 44,
            "sound_rms_base": 40,
            "current_a": 0.8 if cmd["fan_relay"] else 0,
            "voltage_v": 12,
            "dc": True,
            "meter_ok": True,
            "fan_actual": bool(cmd["fan_relay"]),
        }
        for i, (n, p) in enumerate([(N1, air), (N2, load)]):
            # Deterministic drill link observations; WEAK_LINK adds failed attempts and slow replies.
            fails = (step + i) % 3 if weak else 0
            link[n] = link.get(n, 0) + 1 + fails
            p.update(
                rssi_dbm=(-84 - (step + i) % 5) if weak else (-58 - (step + i) % 4),
                rtt_ms=float((240 + ((step * 7 + i) % 6) * 35) if weak else (18 + (step + i) % 5)),
                tx_attempts=link[n],
                tx_fail_streak=fails,
                period_ms=5000,
                fw="drill-1",
                schema_version=1,
            )
            sig = compute_hmac(key(n, True), n, step, ts, p)
            packet = Packet(node=n, seq=step, ts=ts, payload=p, sig=sig)
            if buffer is not None:
                buffer.append(packet)
                continue
            code, msg = accept(db, s, packet)
            if code != 201:
                raise HTTPException(code, msg)
    s["last_tick"] = time.time()


def simulated_nxp(db, s):
    """Drill only: send each node's window through the firmware-equivalent NXP stand-in."""
    end = s.get("sim_time", time.time())
    s["nxp_seq"] = s.get("nxp_seq", 0) + 1
    for i, w in enumerate(linkhealth.windows(db, end)):
        if w["status"] == "NO_DATA":
            continue
        rid = (s["nxp_seq"] * 2 + i) % 2**32
        req = linkhealth.request_line(rid, w)
        linkhealth.store_prediction(db, w["node"], w, rid, end, req, linkhealth.simulated_nxp(req), "simulated", received_at=end)


@router.post("/breathenet/simulate-hazard")
async def scenario(body: Scenario):
    with session(True) as (db, s):
        old, prev = s["hazard_state"], deepcopy(s["incident"])
        simulate(db, s, body.scenario, 4 if body.scenario == "NORMAL" else 3)
    await notify(True, old, prev)
    return public_room(s)


@router.post("/demo/reconnect")
async def reconnect():
    # Reuse the actual ordered ingestion path, including one duplicate retry.
    with session(True) as (db, s):
        old, prev = s["hazard_state"], deepcopy(s["incident"])
        pending = []
        simulate(db, s, s.get("scenario", "NORMAL"), 4, pending)
        accepted, results = accept_batch(db, s, list(reversed(pending)) + [pending[0]])
    await notify(True, old, prev)
    return {"accepted": accepted, "rejected": len(results) - accepted}


@router.post("/demo/tick")
async def tick():
    with session(True) as (db, s):
        if time.time() - s.get("last_tick", 0) < 4.8:
            return {"advanced": False}
        old, prev = s["hazard_state"], deepcopy(s["incident"])
        simulate(db, s, s.get("scenario", "NORMAL"), 1 if s["nodes"] else 60)
        simulated_nxp(db, s)
        care.seed_drill(db, s["sim_time"], s["location"]["lat"] if s.get("location") else 12.92727, s["location"]["lng"] if s.get("location") else 77.52622)
    await notify(True, old, prev)
    return {"advanced": True}


@router.post("/resilience/toggle")
def toggle(body: Toggle, demo: bool = False):
    with session(demo) as (db, s):
        s["offline"] = body.offline
        append(db, "wan_drill", body.model_dump())
        return body


@router.get("/carbon/summary")
def summary(demo: bool = False):
    with session(demo, False) as (db, s):
        return carbon.summary(db, s)


@router.get("/carbon/wallet")
def wallet(demo: bool = False):
    with session(demo, False) as (db, _s):
        return carbon.wallet(db)


@router.post("/carbon/sale")
def sale(body: Sale, demo: bool = False):
    with session(demo) as (db, s):
        if not verify(db, s)["valid"]:
            raise HTTPException(409, "Resolve the ledger check before spending.")
        return carbon.transact(db, body.credits, body.buyer, body.action)


def trial_time(s):
    return s.get("sim_time", time.time()) if s["source"] == "simulated" else time.time()


@router.post("/runs/start")
def start(body: Run, demo: bool = False):
    with session(demo) as (db, s):
        if db.execute("SELECT 1 FROM runs WHERE stop IS NULL").fetchone():
            raise HTTPException(409, "Stop the open run first.")
        s.pop("meter", None)
        db.execute("INSERT INTO runs VALUES(NULL,?,?,NULL)", (body.mode, trial_time(s)))
        append(db, "run_started", body.model_dump())
        return carbon.compare(db)[0]


@router.post("/runs/stop")
def stop(demo: bool = False):
    with session(demo) as (db, s):
        if not db.execute(
            "UPDATE runs SET stop=? WHERE stop IS NULL", (trial_time(s),)
        ).rowcount:
            raise HTTPException(409, "No open run.")
        s.pop("meter", None)
        append(db, "run_stopped", {})
        return carbon.compare(db)[0]


@router.get("/runs/compare")
def compare(demo: bool = False):
    with session(demo, False) as (db, _s):
        return carbon.compare(db)


@router.get("/ledger/verify")
def check(demo: bool = False):
    with session(demo, False) as (db, s):
        return audit(db, s)


@router.get("/ledger/records")
def records(demo: bool = False):
    with session(demo, False) as (db, _s):
        return rows(
            db,
            "SELECT id,node,seq,ts,kind,sig_ok,prev_hash,record_hash FROM readings ORDER BY id DESC LIMIT 60",
        )


@router.post("/ledger/tamper_demo")
def tamper(demo: bool = False):
    with session(demo) as (db, s):
        if not s.pop("tamper", None):
            row = db.execute(
                "SELECT id FROM readings WHERE length(sig)>0 ORDER BY id DESC LIMIT 1"
            ).fetchone()
            if not row:
                raise HTTPException(409, "Collect a signed reading first.")
            s["tamper"] = row[0]
        return audit(db, s)


@router.post("/copilot/ask")
async def ask(body: Ask, demo: bool = False):
    with session(demo, False) as (db, s):
        context = copilot.facts(db, s)
    result = await copilot.answer(body.question, body.domain, context, s["offline"])
    with session(demo) as (db, s):
        db.execute(
            "INSERT INTO recs VALUES(NULL,?,?,?)",
            (time.time(), result["evaluation_source"], result["answer"]),
        )
    return result


@router.post("/response/assign")
async def assign(body: Assign, demo: bool = False):
    d = incidents.coordinator(demo)
    with session(demo, False) as (_, s):
        incident = s["incident"]
        if not incident or body.ambulance_id not in d.active_offers:
            raise HTTPException(409, "Select an offered unit for an open incident.")
        incident_id = incident["capsule"]["patient_id"]
    result = await d.respond_to_offer_atomic(incident_id, body.ambulance_id, "ACCEPT")
    if not result["success"]:
        raise HTTPException(409, result["message"])
    with session(demo) as (db, s):
        active = s["incident"]
        if not active or active["capsule"]["patient_id"] != incident_id:
            raise HTTPException(409, "The incident changed during assignment.")
        s["assigned"] = body.ambulance_id
        append(db, "demo_unit_assigned", body.model_dump())
        assigned_at = result["state"]["active_emergency"]["assigned_at"]
        incident_archive.record_transition(db, active, "unit_assigned", assigned_at)
    return result


@router.post("/response/delay")
async def delay(body: Delay, demo: bool = False):
    with session(demo) as (db, s):
        if not s["incident"]:
            raise HTTPException(409, "No open SOS")
        s["incident"]["capsule"]["time_to_help"] = body.hours
        incidents.sign(db, s)
    await notify(demo, s["hazard_state"])
    return s["incident"]


@router.get("/response/incidents")
def response_incidents(demo: bool = False) -> list[incident_archive.IncidentSummary]:
    with session(demo=demo, write=False) as (db, _):
        return incident_archive.list_incidents(db)


@router.get("/response/incidents/{incident_id}/report")
def incident_report(
    incident_id: str, response: Response, demo: bool = False
) -> incident_archive.IncidentReport:
    if not re.fullmatch(r"SOS-[0-9a-f]{10}", incident_id):
        raise HTTPException(404, "Incident report not found.")
    with session(demo=demo, write=False) as (db, state):
        report = incident_archive.get_report(db, state, incident_id)
    if report is None:
        raise HTTPException(404, "Incident report not found.")
    response.headers["Content-Disposition"] = (
        f'attachment; filename="triarch-incident-{incident_id}.json"'
    )
    response.headers["Cache-Control"] = "no-store"
    return report


@router.get(
    "/response/incidents/{incident_id}/report/translated",
    dependencies=[Depends(lang.require_operator), Depends(lang.rate_limit_lang)],
)
async def translated_incident_report(
    incident_id: str,
    response: Response,
    lang_code: str = Query("en-IN", alias="lang"),
    demo: bool = False,
):
    if not re.fullmatch(r"SOS-[0-9a-f]{10}", incident_id):
        raise HTTPException(404, "Incident report not found.")
    try:
        with session(demo=demo, write=False) as (db, state):
            prepared = lang.prepare_translated_report(db, state, incident_id, lang_code)
    except SarvamError as exc:
        raise HTTPException(exc.status_code, exc.message) from None
    if prepared is None:
        raise HTTPException(404, "Incident report not found.")
    response.headers["Cache-Control"] = "no-store"
    if prepared["ready"]:
        return prepared["payload"]
    completed = await lang.translate_prepared_report(prepared)
    if completed["store"]:
        with session(demo=demo, write=True) as (db, _):
            lang.store_translated_report(db, incident_id, prepared["target_lang"], completed)
    return completed["payload"]


@router.get("/station")
def hospital_station(response: Response, demo: bool = False):
    response.headers["Cache-Control"] = "no-store"
    with session(demo, False) as (db, state):
        return station.snapshot(db, state)


class RoomCheck(Model):
    checked: Literal[True]


async def transition(incident_id, demo, resolve):
    with session(demo) as (db, s):
        inc = s.get("incident")
        if not inc or inc["capsule"]["patient_id"] != incident_id:
            raise HTTPException(
                409, "This incident is no longer active. Refresh the room."
            )
        before = deepcopy(inc)
        incidents.respond(db, s, resolve, "local console")
        row = db.execute(
            "SELECT * FROM response_incidents WHERE id=?", (incident_id,)
        ).fetchone()
        result = incident_archive.summarize(row)
    await notify(demo, s["hazard_state"], before)
    return result


@router.post("/response/incidents/{incident_id}/acknowledge", dependencies=[Depends(lang.require_operator)])
async def acknowledge(incident_id: str, demo: bool = False):
    return await transition(incident_id, demo, False)


@router.post("/response/incidents/{incident_id}/resolve", dependencies=[Depends(lang.require_operator)])
async def resolve(incident_id: str, body: RoomCheck, demo: bool = False):
    return await transition(incident_id, demo, True)


@router.get("/overview")
def overview(demo: bool = False):
    from backend.merge_engine.service import hospital_capacity_state

    with session(demo, False) as (db, s):
        room = room_status(db, s)
        inc = s["incident"]
        patients = [] if demo else list(merge_engine.get_all_patients())
        if demo and inc:
            patients = [CaseCapsule(**inc["capsule"])]
        queue = []
        for patient in patients:
            metrics = calculate_clinical_metrics(patient)
            queue.append(
                {
                    "id": patient.patient_id,
                    "name": patient.patient_name,
                    "priority": metrics["priority_score"],
                    "hours": patient.time_to_help,
                    "color": patient.triage_color,
                }
            )
        return {
            "room": room,
            "devices": devices(db, demo),
            "carbon": carbon.summary(db, s),
            "wallet": carbon.wallet(db),
            "runs": carbon.compare(db),
            "ledger": audit(db, s),
            "events": rows(
                db,
                "SELECT id,ts,kind,node,record_hash,CASE WHEN kind='batch_sync' THEN payload_json END AS detail FROM readings WHERE kind NOT IN ('sample','credit') ORDER BY id DESC LIMIT 20",
            ),
            "history": rows(
                db,
                "SELECT ts,score FROM breathenet_telemetry WHERE node=? ORDER BY id DESC LIMIT 30",
                (N2,),
            )[::-1],
            "dispatch": incidents.coordinator(demo).get_state(),
            "blood": get_blood_bank_state(),
            "capacity": hospital_capacity_state,
            "queue": sorted(queue, key=lambda x: -x["priority"]),
        }


def room_evaluation(capsule):
    hours = capsule.time_to_help
    mode = (
        "ACUTE_STABILIZATION"
        if hours <= 0.5
        else "PROLONGED_FIELD_CARE"
        if hours >= 24
        else "TACTICAL_STANDARD"
    )
    return {
        "patient_id": capsule.patient_id,
        "clinical_summary": "Building SOS. Patient condition is unknown.",
        "red_flag_triggers": capsule.red_flags,
        "protocol_mode": mode,
        "evaluation_source": "deterministic_local",
        "triage_level": "IMMEDIATE_RED",
        "priority_score": calculate_clinical_metrics(capsule)["priority_score"],
        "action_steps": [
            "Follow the site emergency plan and call local emergency services from safety.",
            "Confirm location, people affected and resource availability with a responder.",
        ],
    }


@router.get("/continuity")
def continuity_status(response: Response):
    from .continuity import status

    response.headers["Cache-Control"] = "no-store"
    return status()


# --- City Command resource directory ---------------------------------------


class StockItem(Model):
    item: str = Field(min_length=1, max_length=80)
    category: Literal["general", "emergency", "oxygen", "first_aid", "burn_care"]
    quantity: int = Field(ge=0, le=100000, strict=True)
    unit: str = Field(min_length=1, max_length=20)


class StockReport(Model):
    items: list[StockItem] = Field(min_length=1, max_length=50)


class BloodRequest(Model):
    bank_id: str = Field(min_length=1, max_length=40)
    blood_group: Literal["O-", "O+", "A-", "A+", "B-", "B+", "AB-", "AB+"]
    component: Literal["PRBC", "WHOLE_BLOOD", "FFP", "PLATELETS"] = "PRBC"
    units: int = Field(ge=1, le=6, strict=True)


@router.get("/resources")
def city_resources(response: Response, demo: bool = False):
    """Hospitals, pharmacies, blood banks and ambulances around the open SOS or building."""
    response.headers["Cache-Control"] = "no-store"
    with session(demo) as (db, s):
        return resources.directory(db, s, demo)


@router.post("/resources/pharmacies/{pharmacy_id}/stock")
async def pharmacy_stock(pharmacy_id: str, body: StockReport, demo: bool = False):
    """Stock feed for a directory pharmacy. Values are stored as 'reported' with their time."""
    from backend.merge_engine.service import broadcast_ws

    with session(demo) as (db, _s):
        at = resources.report_stock(db, pharmacy_id, [i.model_dump() for i in body.items])
    if at is None:
        raise HTTPException(404, "Unknown pharmacy.")
    await broadcast_ws("RESOURCE_UPDATE", {"pharmacy_id": pharmacy_id, "demo": demo})
    return {"pharmacy_id": pharmacy_id, "reported_at": at, "items": len(body.items)}


@router.post("/resources/blood/request")
async def blood_request(body: BloodRequest, demo: bool = False):
    """Raise a blood request through the simulated blood bank network (simulation only)."""
    from backend.merge_engine.blood_bank_engine import process_blood_bank_action
    from backend.merge_engine.models import BloodBankActionRequest
    from backend.merge_engine.service import broadcast_ws

    if not demo:
        raise HTTPException(
            409,
            "No blood bank network is connected to this gateway. Call the blood bank directly.",
        )
    banks = {b.bank_id: b.name for b in get_blood_bank_state().facilities}
    if body.bank_id not in banks:
        raise HTTPException(404, "Unknown blood bank.")
    with session(demo) as (db, s):
        inc = s["incident"]
        patient = inc["capsule"]["patient_id"] if inc else None
        state = process_blood_bank_action(
            BloodBankActionRequest(
                action="CREATE_REQUEST",
                bank_id=body.bank_id,
                abo=body.blood_group.rstrip("+-"),
                rh="NEGATIVE" if body.blood_group.endswith("-") else "POSITIVE",
                component_type=body.component,
                units_requested=body.units,
                patient_id=patient or "DRILL",
                patient_name_or_alias="TRIARCH drill" + (" · " + patient if patient else ""),
                destination_facility="TRIARCH Room A (simulation)",
                clinical_indication="Simulation request from City Command.",
            )
        )
        order = state.requests[0]
        record = append(
            db,
            "blood_request",
            {**body.model_dump(), "request_id": order.request_id, "incident": patient},
        )
    await broadcast_ws("BLOODBANK_UPDATE", {"request_id": order.request_id})
    return {
        "request_id": order.request_id,
        "status": order.status,
        "bank": banks[body.bank_id],
        "record_hash": record,
        "simulation": True,
    }


@router.get("/breathenet/history")
def breathenet_history(response: Response, demo: bool = False, limit: int = 180):
    """Stored room samples for trend charts, oldest first. Only recorded samples are returned."""
    response.headers["Cache-Control"] = "no-store"
    limit = max(10, min(limit, 720))
    keys = {
        N1: ("temp_c", "rh_pct", "mq135", "flame"),
        N2: ("sound_rms", "mq7_raw", "mq3", "current_a", "voltage_v", "fan_actual", "dc", "meter_ok"),
    }
    with session(demo, False) as (db, _s):
        raw = rows(
            db,
            "SELECT ts,node,score,hazard_state,snapshot FROM breathenet_telemetry ORDER BY id DESC LIMIT ?",
            (limit,),
        )
    out, seen = [], set()
    for r in reversed(raw):
        if r["ts"] in seen:
            continue
        seen.add(r["ts"])
        try:
            snap = json.loads(r["snapshot"])
        except (TypeError, ValueError):
            continue
        point = {"ts": r["ts"], "node": r["node"], "score": r["score"], "hazard": r["hazard_state"]}
        for node, fields in keys.items():
            values = snap.get(node) or {}
            for f in fields:
                point[f] = values.get(f)
        v, a = point.pop("voltage_v"), point.pop("current_a")
        valid = point.pop("dc") and point.pop("meter_ok", None)
        point.pop("meter_ok", None)
        # Same rule as the energy view: only a validated DC voltage/current pair is power.
        point["power_w"] = round(v * a, 4) if valid and v is not None and a is not None else None
        out.append(point)
    return {"source": "simulated" if demo else "hardware", "points": out}


# --- Sarvam AI multilingual communication -----------------------------------


class TranslateBody(Model):
    text: str = Field(min_length=1, max_length=6000)
    target_language_code: str = Field(min_length=2, max_length=16)
    source_language_code: str = Field("auto", min_length=2, max_length=16)
    model: Literal["mayura:v1", "sarvam-translate:v1"] = "mayura:v1"


class SpeakBody(Model):
    text: str = Field(min_length=1, max_length=5000)
    language_code: str = Field(min_length=2, max_length=16)
    prefer_cache: bool = False


class LangMessageBody(Model):
    role: Literal["patient", "staff"]
    request_kind: Literal["sos", "non_emergency"] = "sos"
    language_code: str = Field(min_length=2, max_length=16)
    original_text: str = Field(min_length=1, max_length=2500)
    english_text: str = Field("", max_length=2500)
    translated_text: str = Field("", max_length=2500)
    incident_id: str | None = Field(None, max_length=32)
    offline_fallback: bool = False
    reviewed: bool = True


@router.get("/lang/status")
def lang_status(response: Response):
    """Availability, supported languages, and pre-cached offline phrase status."""
    response.headers["Cache-Control"] = "no-store"
    return lang.status_summary()


@router.post(
    "/lang/transcribe",
    dependencies=[Depends(lang.require_operator), Depends(lang.rate_limit_lang)],
)
async def lang_transcribe(
    file: UploadFile = File(...),
    language_code: str | None = Form(None),
    duration_s: float | None = Form(None),
    consent: bool = Form(False),
):
    """Transcribe a single <=30s audio clip (requiring consent) and discard audio after transcription."""
    if not consent:
        raise HTTPException(400, "Explicit on-screen microphone consent is required.")
    audio_bytes = await file.read()
    try:
        return await lang.process_patient_speech(
            audio_bytes,
            filename=file.filename,
            content_type=file.content_type,
            language_code=language_code,
            duration_s=duration_s,
        )
    except SarvamError as exc:
        raise HTTPException(exc.status_code, exc.message) from None


@router.post(
    "/lang/translate",
    dependencies=[Depends(lang.require_operator), Depends(lang.rate_limit_lang)],
)
async def lang_translate(body: TranslateBody):
    """Translate text between supported languages with sentence-boundary splitting."""
    try:
        translated = await sarvam_translate(
            body.text,
            target=body.target_language_code,
            source=body.source_language_code,
            model=body.model,
        )
    except SarvamError as exc:
        raise HTTPException(exc.status_code, exc.message) from None
    return {
        "source_language_code": body.source_language_code,
        "target_language_code": body.target_language_code,
        "translated_text": translated,
        "disclaimer": lang.DISCLAIMER_TEXT,
    }


@router.post(
    "/lang/speak",
    dependencies=[Depends(lang.require_operator), Depends(lang.rate_limit_lang)],
)
async def lang_speak(body: SpeakBody):
    """Synthesize speech WAV via Sarvam TTS or fall back to cached local fixed phrases."""
    try:
        return await lang.speak_with_cache(
            body.text, body.language_code, prefer_cache=body.prefer_cache
        )
    except SarvamError as exc:
        raise HTTPException(exc.status_code, exc.message) from None


@router.get("/lang/messages")
def lang_messages(
    response: Response,
    demo: bool = False,
    incident_id: str | None = None,
    limit: int = 50,
):
    """Return text-only multilingual patient/staff communication log."""
    response.headers["Cache-Control"] = "no-store"
    with session(demo=demo, write=False) as (db, _):
        return {"messages": lang.list_messages(db, incident_id=incident_id, limit=limit)}


@router.post(
    "/lang/messages",
    status_code=201,
    dependencies=[Depends(lang.require_operator), Depends(lang.rate_limit_lang)],
)
async def lang_post_message(body: LangMessageBody, demo: bool = False):
    """Attach a patient message or staff reply to an open SOS or non-emergency log."""
    from backend.merge_engine.service import broadcast_ws

    with session(demo=demo) as (db, state):
        incident_id = body.incident_id
        if body.request_kind == "sos" and not incident_id and state.get("incident"):
            incident_id = state["incident"]["capsule"]["patient_id"]
        if incident_id and not re.fullmatch(r"SOS-[0-9a-f]{10}", incident_id):
            raise HTTPException(400, "Invalid incident id format.")
        try:
            saved = lang.save_message(
                db,
                incident_id=incident_id,
                request_kind=body.request_kind if incident_id or body.request_kind == "non_emergency" else "non_emergency",
                role=body.role,
                language_code=body.language_code,
                original_text=body.original_text,
                english_text=body.english_text or body.original_text,
                translated_text=body.translated_text or body.english_text or body.original_text,
                offline_fallback=body.offline_fallback,
                reviewed=body.reviewed,
            )
        except SarvamError as exc:
            raise HTTPException(exc.status_code, exc.message) from None
    await broadcast_ws("LANG_MESSAGE", {"demo": demo, "message": saved})
    return saved


# --- Connectivity brain and room evidence -----------------------------------

MODEL_STATUS = {
    "state": "MODEL_UNAVAILABLE",
    "triarch_contract": ["rssi_dbm", "pdr", "rtt_ms", "jitter_ms", "max_loss_burst", "availability"],
    "reason": "No model trained on these six local-link metrics has been approved. "
    "The REsq-mesh reference models need inputs TRIARCH does not measure.",
    "reference_models": [
        {
            "name": "Nirantara INT8",
            "sha256": "e4875d1643ebb1ac08284e64e41f5307b068eca018527a4291cb14f7787aae9d",
            "inputs": 22,
            "classes": ["CRITICAL", "DEGRADING", "HEALTHY"],
            "verified": "Hash and published golden vector reproduced on the host interpreter.",
            "blocker": "Inputs include two internet links, DNS time, patient vitals, GPS and sample_index.",
        },
        {
            "name": "REsq-mesh wireless link (ml_inference.cpp)",
            "inputs": 6,
            "blocker": "Needs SNR, retry count and channel-busy ratio, which this ESP32 setup does not provide.",
        },
        {"name": "network_anomaly", "inputs": 4, "blocker": "Needs DNS resolution time, which a local link does not have."},
    ],
    "doc": "firmware/nxp-connectivity/model/REFERENCE_MODELS.md",
}


@router.get("/connectivity")
def connectivity(response: Response, demo: bool = False):
    """Six link metrics per node, the NXP connectivity state and model provenance."""
    from .continuity import status as heartbeat

    response.headers["Cache-Control"] = "no-store"
    with session(demo, False) as (db, s):
        end = s.get("sim_time", time.time()) if demo else time.time()
        nodes = linkhealth.windows(db, end)
        predictions = linkhealth.latest_predictions(db)
        last_sent = db.execute(
            "SELECT max(sent_at) FROM nxp_predictions WHERE source='hardware'"
        ).fetchone()[0]
    for w in nodes:
        w["prediction"] = predictions[w["node"]]
    return {
        "schema_version": 1,
        "mode": "demo" if demo else "live",
        "source": "simulated" if demo else "hardware",
        "generated_at": end,
        "window_s": linkhealth.WINDOW_S,
        "fresh_s": linkhealth.FRESH_S,
        "definitions": linkhealth.DEFINITIONS,
        "nodes": nodes,
        "nxp": {
            "heartbeat": {"status": "simulated", "source": "simulated"} if demo else heartbeat(),
            "host": "simulated" if demo else ("requests_seen" if last_sent else "not_running"),
            "last_request_at": last_sent,
            "model": MODEL_STATUS,
        },
        "failover": {
            "wan": "drill_offline" if s.get("offline") else "not_measured",
            "local_gateway": "reachable",
            "note": "This page is served by the local gateway. Internet reachability is not measured; the WAN drill is a software flag.",
        },
    }


def fan_feedback(load, fresh_sample):
    """Measured ACS712 current decides feedback; a relay command alone never does."""
    raw = os.getenv("TRIARCH_FAN_MIN_CURRENT_A")
    try:
        threshold = float(raw) if raw else None
    except ValueError:
        threshold = None
    current = load.get("current_a")
    valid = fresh_sample and load.get("meter_ok") is True and current is not None
    if not valid:
        feedback = "UNAVAILABLE"
    elif threshold is None:
        feedback = "MEASURED_UNCLASSIFIED"
    else:
        feedback = "CURRENT_DETECTED" if current >= threshold else "NO_CURRENT"
    return {
        "current_a": current if valid else None,
        "current_ts": load.get("ts") if valid else None,
        "meter_valid": bool(valid),
        "feedback": feedback,
        "threshold_a": threshold,
        "relay_state_reported": load.get("relay_state"),
        "fan_actual_reported": load.get("fan_actual"),
    }


@router.get("/evidence")
def evidence(response: Response, demo: bool = False):
    """Room evidence: fan command vs measured current, GPS validity, badge events, integrity counters."""
    response.headers["Cache-Control"] = "no-store"
    with session(demo, False) as (db, s):
        room = public_room(s)
        now = s.get("sim_time", time.time()) if demo else time.time()
        a, b = s["nodes"].get(N1, {}), s["nodes"].get(N2, {})
        b_fresh = bool(b) and fresh(s, b, now)
        gps_fix = b.get("gps_fix") if b else None
        counts = dict(
            db.execute(
                "SELECT count(*) FILTER(WHERE kind='replay') replays,"
                " count(*) FILTER(WHERE kind='bad_signature') bad_signatures,"
                " count(*) FILTER(WHERE kind='sample') samples FROM readings"
            ).fetchone()
        )
        badges = rows(
            db, "SELECT ts,role,action,response_time_s,sig_ok FROM rfid_logs ORDER BY id DESC LIMIT 8"
        )
        nodes = devices(db, demo)
        ledger = audit(db, s)
    return {
        "schema_version": 1,
        "source": s["source"],
        "fan": {
            "relay_command": room["cmd"].get("fan_relay"),
            "command_held": bool(room["cmd"].get("hold")),
            **fan_feedback(b, b_fresh),
        },
        "gps": {
            "fix": gps_fix,
            "valid": gps_fix == "GPS" and b_fresh,
            "lat": b.get("lat") if gps_fix == "GPS" else None,
            "lng": b.get("lng") if gps_fix == "GPS" else None,
            "ts": b.get("ts"),
            "fallback": None if gps_fix == "GPS" else "Configured building anchor (not a GPS measurement)",
        },
        "rfid": {"node": N1, "events": badges},
        "integrity": {
            "nodes": [
                {k: n[k] for k in ("node", "last_seq", "sig_failures", "status")} for n in nodes
            ],
            **counts,
            "ledger_valid": ledger["valid"],
            "ledger_count": ledger["count"],
        },
    }


# --- Care: casualties, triage queue, golden hour handoff ----------------------

BLOOD_GROUP = Literal["O-", "O+", "A-", "A+", "B-", "B+", "AB-", "AB+"]


class VitalsIn(Model):
    heart_rate: float | None = Field(None, ge=20, le=250)
    spo2: float | None = Field(None, ge=50, le=100)
    systolic_bp: float | None = Field(None, ge=40, le=260)
    respiratory_rate: float | None = Field(None, ge=2, le=70)
    temperature: float | None = Field(None, ge=30, le=44)
    fall_detected: bool | None = None


class CasualtyIn(Model):
    label: str = Field(min_length=1, max_length=80)
    incident_id: str | None = Field(None, pattern=r"^SOS-[0-9a-f]{10}$")
    onset_minutes_ago: int = Field(0, ge=0, le=720)
    blood_group: BLOOD_GROUP | None = None
    red_flags: list[str] = Field(default_factory=list, max_length=8)
    vitals: VitalsIn | None = None
    notes: str | None = Field(None, max_length=300)


class StatusIn(Model):
    status: Literal["waiting", "in_care", "handed_off", "closed"]


class HandoffIn(Model):
    hospital_id: str = Field(min_length=1, max_length=40)


def _now(s, demo):
    return s.get("sim_time", time.time()) if demo else time.time()


def _active(db, s):
    inc = s.get("incident")
    if not inc:
        return None
    row = db.execute("SELECT opened_at FROM response_incidents WHERE id=?", (inc["capsule"]["patient_id"],)).fetchone()
    gps = inc["capsule"]["gps"]
    return {"id": inc["capsule"]["patient_id"], "opened_at": row[0] if row else inc["capsule"]["timestamp"],
            "blood_group": inc.get("blood_group"), "lat": gps["lat"], "lng": gps["lng"]}


@router.get("/care/queue")
def care_queue(response: Response, demo: bool = False):
    """Harm-ranked casualty queue with reasons and golden-hour clocks."""
    response.headers["Cache-Control"] = "no-store"
    with session(demo) as (db, s):
        directory = resources.directory(db, s, demo)
        er = next((h for h in directory["hospitals"] if h["nearest_emergency"]), None)
        now = _now(s, demo)
        q = care.queue(db, now, er["eta_min_est"] if er else None, _active(db, s))
        stats = care.summary(db)
    return {"source": "simulated" if demo else "hardware", "now": now, "golden_hour_s": care.GOLDEN_HOUR_S,
            "nearest_emergency": er and {k: er[k] for k in ("id", "name", "distance_km", "eta_min_est", "phone")},
            "hospitals": [{k: h[k] for k in ("id", "name", "distance_km", "eta_min_est", "emergency")} for h in directory["hospitals"]],
            "rule": "REsq-mesh harm priority = severity × time sensitivity ÷ hours to definitive care (prototype decision support)",
            **q, "stats": stats}


@router.post("/care/casualties", status_code=201)
def care_create(body: CasualtyIn, demo: bool = False):
    with session(demo) as (db, s):
        now = _now(s, demo)
        loc = s.get("location") or {}
        flags = [f.strip().lower().replace(" ", "_")[:40] for f in body.red_flags if f.strip()]
        cid = care.create(db, body.label, "staff" if not body.incident_id else "sos", now, incident_id=body.incident_id,
                          lat=loc.get("lat"), lng=loc.get("lng"), onset_at=now - body.onset_minutes_ago * 60,
                          blood_group=body.blood_group, red_flags=flags,
                          vitals=body.vitals.model_dump(exclude_none=True) if body.vitals else None, notes=body.notes)
        return care.get(db, cid)


@router.post("/care/casualties/{cid}/vitals")
def care_vitals(cid: str, body: VitalsIn, demo: bool = False):
    values = body.model_dump(exclude_none=True)
    if not values:
        raise HTTPException(422, "Record at least one measured value.")
    with session(demo) as (db, s):
        c = care.record_vitals(db, cid, values, _now(s, demo))
    if not c:
        raise HTTPException(404, "Unknown casualty.")
    return c


@router.post("/care/casualties/{cid}/status")
def care_status(cid: str, body: StatusIn, demo: bool = False):
    with session(demo) as (db, _):
        c = care.set_status(db, cid, body.status)
    if not c:
        raise HTTPException(404, "Unknown casualty.")
    return c


@router.post("/care/casualties/{cid}/handoff")
def care_handoff(cid: str, body: HandoffIn, demo: bool = False):
    with session(demo) as (db, s):
        directory = resources.directory(db, s, demo)
        h = next((x for x in directory["hospitals"] if x["id"] == body.hospital_id), None)
        if not h:
            raise HTTPException(404, "Unknown hospital.")
        out = care.prepare_handoff(db, cid, h, h["distance_km"], h["eta_min_est"], _now(s, demo), "simulation" if demo else "device")
    if not out:
        raise HTTPException(404, "Unknown casualty.")
    return out


@router.post("/care/handoffs/{hid}/received")
def care_received(hid: str, demo: bool = False):
    with session(demo) as (db, s):
        out = care.confirm_received(db, hid, _now(s, demo))
    if not out:
        raise HTTPException(404, "Unknown handoff.")
    return out


@router.get("/care/handoffs/{hid}")
def care_packet(hid: str, response: Response, demo: bool = False):
    if not re.fullmatch(r"HND-[0-9a-f]{8}", hid):
        raise HTTPException(404, "Unknown handoff.")
    with session(demo, False) as (db, _):
        r = db.execute("SELECT * FROM handoffs WHERE id=?", (hid,)).fetchone()
    if not r:
        raise HTTPException(404, "Unknown handoff.")
    response.headers["Content-Disposition"] = f'attachment; filename="triarch-handoff-{hid}.json"'
    return {**json.loads(r["packet_json"]), "id": hid, "record_hash": r["record_hash"], "received_at": r["received_at"]}


# --- AI reports ------------------------------------------------------------------


class ReportIn(Model):
    kind: Literal["shift", "incident"] = "shift"
    incident_id: str | None = Field(None, pattern=r"^SOS-[0-9a-f]{10}$")
    ai: bool = True


@router.post("/reports", status_code=201)
async def report_create(body: ReportIn, demo: bool = False):
    if body.kind == "incident" and not body.incident_id:
        raise HTTPException(422, "Choose an incident.")
    with session(demo, False) as (db, s):
        now = _now(s, demo)
        f = reports.facts(db, s, demo, body.kind, body.incident_id, now)
        offline = bool(s.get("offline"))
    if body.kind == "incident" and not f["incidents"]:
        raise HTTPException(404, "Unknown incident.")
    text, source = await reports.narrative(f, offline) if body.ai else (None, "deterministic (AI not requested)")
    with session(demo) as (db, _):
        return reports.store(db, body.kind, body.incident_id, f, text, source, now)


@router.get("/reports")
def report_list(response: Response, demo: bool = False):
    response.headers["Cache-Control"] = "no-store"
    with session(demo, False) as (db, _):
        return rows(db, "SELECT id,kind,subject,created_at,narrative_source,record_hash FROM reports ORDER BY created_at DESC LIMIT 30")


@router.get("/reports/{rid}")
def report_get(rid: str, response: Response, demo: bool = False, format: Literal["json", "md"] = "json"):
    if not re.fullmatch(r"RPT-[0-9a-f]{8}", rid):
        raise HTTPException(404, "Unknown report.")
    with session(demo, False) as (db, _):
        r = reports.get(db, rid)
    if not r:
        raise HTTPException(404, "Unknown report.")
    if format == "md":
        return Response(reports.markdown(r), media_type="text/markdown",
                        headers={"Content-Disposition": f'attachment; filename="triarch-report-{rid}.md"'})
    return r


# --- Blood network ----------------------------------------------------------------


class BloodAction(Model):
    action: Literal["ACCEPT_REQUEST", "DISPATCH_TRANSFER", "CONFIRM_RECEIPT", "QUARANTINE_UNIT"]
    request_id: str | None = Field(None, max_length=40)
    transfer_id: str | None = Field(None, max_length=40)
    unit_id: str | None = Field(None, max_length=40)
    reason: str | None = Field(None, max_length=200)


@router.get("/blood/network")
def blood_network(response: Response, demo: bool = False):
    """Facilities, FEFO unit list, requests and transfers. Inventory exists in the simulation only."""
    response.headers["Cache-Control"] = "no-store"
    with session(demo) as (db, s):
        directory = resources.directory(db, s, demo)
    if not demo:
        return {"source": "none", "facilities": directory["blood_banks"], "units": [], "requests": [], "transfers": [], "audit": [],
                "note": "No blood bank network is connected. Call the bank to confirm stock."}
    st = get_blood_bank_state()
    st = st.model_dump() if hasattr(st, "model_dump") else st
    units = sorted(st["inventory"], key=lambda u: (u["status"] != "AVAILABLE_RELEASED", u["days_until_expiry"]))
    keep = ("unit_id", "bank_id", "bank_name", "blood_group_display", "component_type", "component_name", "volume_ml",
            "expiry_date", "days_until_expiry", "status", "screening_status", "storage_temp_current", "storage_excursion_detected")
    return {
        "source": "simulated",
        "facilities": directory["blood_banks"],
        "units": [{k: u.get(k) for k in keep} for u in units],
        "requests": st["requests"],
        "transfers": st.get("transfers", []),
        "audit": st.get("audit_log", [])[:15],
        # Counted from the unit list shown, not from fixture totals.
        "kpis": {
            "units_listed": len(units),
            "available": sum(u["status"] == "AVAILABLE_RELEASED" for u in units),
            "o_negative_available": sum(u["status"] == "AVAILABLE_RELEASED" and u["blood_group_display"] == "O-" for u in units),
            "expiring_within_7_days": sum(u["status"] == "AVAILABLE_RELEASED" and 0 <= u["days_until_expiry"] <= 7 for u in units),
            "quarantined_or_held": sum("QUARANTIN" in u["status"] or "HOLD" in u["status"] for u in units),
            "storage_excursions": sum(bool(u.get("storage_excursion_detected")) for u in units),
            "transfers_in_transit": sum("TRANSIT" in t.get("transfer_status", "") for t in st.get("transfers", [])),
        },
    }


@router.post("/blood/action")
async def blood_action(body: BloodAction, demo: bool = False):
    from backend.merge_engine.blood_bank_engine import process_blood_bank_action
    from backend.merge_engine.models import BloodBankActionRequest
    from backend.merge_engine.service import broadcast_ws

    if not demo:
        raise HTTPException(409, "No blood bank network is connected to this gateway.")
    st = get_blood_bank_state()
    if body.action in ("ACCEPT_REQUEST", "DISPATCH_TRANSFER") and not any(r.request_id == body.request_id for r in st.requests):
        raise HTTPException(404, "Unknown request.")
    if body.action == "CONFIRM_RECEIPT" and not any(t.transfer_id == body.transfer_id for t in st.transfers):
        raise HTTPException(404, "Unknown transfer.")
    if body.action == "QUARANTINE_UNIT" and not any(u.unit_id == body.unit_id for u in st.inventory):
        raise HTTPException(404, "Unknown blood unit.")
    process_blood_bank_action(BloodBankActionRequest(action=body.action, request_id=body.request_id, transfer_id=body.transfer_id,
                                                     unit_id=body.unit_id, reason_or_notes=body.reason,
                                                     actor_name="TRIARCH drill console"))
    with session(demo) as (db, _):
        digest = append(db, "blood_" + body.action.lower(), body.model_dump())
    await broadcast_ws("BLOODBANK_UPDATE", {"action": body.action})
    return {"ok": True, "record_hash": digest, "simulation": True}


# --- Link history (failover view) ---------------------------------------------------


@router.get("/connectivity/history")
def connectivity_history(response: Response, demo: bool = False, points: int = 24, step_s: float = 30):
    """Sliding windows back in time for trend charts. Values come from stored packets only."""
    response.headers["Cache-Control"] = "no-store"
    points, step_s = max(4, min(points, 120)), max(5.0, min(step_s, 600.0))
    with session(demo, False) as (db, s):
        end = _now(s, demo)
        series = {n: [] for n in linkhealth.NODES}
        for i in range(points - 1, -1, -1):
            t = end - i * step_s
            for w in linkhealth.windows(db, t):
                series[w["node"]].append({"ts": t, "status": w["status"], "queue": w.get("queue"), **w["metrics"]})
    return {"source": "simulated" if demo else "hardware", "step_s": step_s, "window_s": linkhealth.WINDOW_S, "series": series}
