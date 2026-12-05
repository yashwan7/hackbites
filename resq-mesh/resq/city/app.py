"""City control room: REsq-mesh console (runs on a laptop).

Receives signed SOS packets, rejects forged or replayed ones, runs deterministic triage,
reserves resources, sends the ack back to the building, then asks the local LLM for a briefing.
Run:  python -m resq.city
"""
import asyncio
import copy
import json
import logging
import os
import threading
import time
from contextlib import asynccontextmanager

from fastapi import FastAPI, HTTPException, WebSocket
from fastapi.responses import FileResponse, Response
from fastapi.staticfiles import StaticFiles

from resq import config, contract
from resq.city.planner import make_plan
from resq.city.triage import triage
from resq.live import EventStore, Hub, make_client
from resq.security import ReplayGuard, verify_sos

log = logging.getLogger("resq.city")
HERE = os.path.dirname(__file__)
STATIC = os.path.join(HERE, "static")
TILES = os.environ.get("RESQ_TILES_DIR", os.path.join(HERE, "tiles"))

with open(os.path.join(HERE, "data", "registry.json")) as f:
    REGISTRY_SEED = json.load(f)

lock = threading.RLock()
registry = copy.deepcopy(REGISTRY_SEED)
incidents = {}         # sos_id -> incident
rejected = []          # last forged / replayed / malformed packets (shown to judges)
guard = ReplayGuard(window=config.REPLAY_WINDOW_S)
hub = Hub()
store = None
_client = None


def _reject(reason: str, data):
    item = {"at": time.time(), "reason": reason, "sos_id": data.get("sos_id") if isinstance(data, dict) else None}
    with lock:
        rejected.append(item)
        del rejected[:-30]
    log.warning("SOS rejected: %s", item)
    hub.publish("rejected", item)


def _ack_payload(inc: dict) -> dict:
    t = inc["triage"]
    h = t["hospital"]["chosen"]
    return {
        "sos_id": inc["sos_id"],
        "hospital": h["name"] if h else None,
        "blood_bank": t["blood_bank"]["name"] if t["blood_bank"] else None,
        "eta_min": t["first_on_scene_min"],
        "responders": [r["id"] for r in t["responders"] if r.get("id")],
    }


def _reserve(t: dict, severity: int):
    """Mark responders busy and hold one ICU bed for severity 3 (released on resolve)."""
    ids = {r["id"] for r in t["responders"] if r.get("id")}
    for r in registry["responders"]:
        if r["id"] in ids:
            r["status"] = "busy"
    held = None
    h = t["hospital"]["chosen"]
    if h and severity >= 3:
        for reg_h in registry["hospitals"]:
            if reg_h["id"] == h["id"] and reg_h["icu_free"] > 0:
                reg_h["icu_free"] -= 1
                held = h["id"]
    return held


def _plan_worker(sos_id: str):
    with lock:
        inc = copy.deepcopy(incidents.get(sos_id))
    if not inc:
        return
    text, source = make_plan(inc)
    with lock:
        if sos_id not in incidents:  # demo was reset meanwhile
            return
        incidents[sos_id]["plan"] = text
        incidents[sos_id]["plan_source"] = source
        out = copy.deepcopy(incidents[sos_id])
    hub.publish("incident", out)


def handle_sos(data):
    if not isinstance(data, dict):
        return _reject("not JSON", {})
    missing = contract.missing_fields(data, contract.SOS_FIELDS)
    if missing:
        return _reject(f"missing fields {missing}", data)
    if data["hazard"] not in contract.HAZARDS:
        return _reject(f"unknown hazard {data['hazard']}", data)
    if not verify_sos(data, config.SHARED_KEY):
        return _reject("bad signature (HMAC mismatch)", data)
    verdict = guard.check(str(data["bid"]), int(data["seq"]), str(data["sos_id"]))
    if verdict == "replay":
        return _reject("replayed packet (old or reused sequence number)", data)
    if verdict == "retry":
        with lock:
            inc = incidents.get(data["sos_id"])
            if inc:
                inc["retries"] += 1
                ack = _ack_payload(inc)
        if inc:
            _client.publish(contract.T_ACK, json.dumps(ack), qos=1)
        return

    sos = {k: data[k] for k in contract.SOS_FIELDS if k != "hmac"}
    sos["lat"], sos["lon"] = float(sos["lat"]), float(sos["lon"])
    with lock:
        t = triage(sos, registry)
        held = _reserve(t, int(sos["severity"]))
        inc = {**sos, "received_at": time.time(), "triage": t, "status": "dispatched",
               "icu_held": held, "retries": 0, "plan": None, "plan_source": "pending"}
        incidents[sos["sos_id"]] = inc
        ack = _ack_payload(inc)
        out = copy.deepcopy(inc)
    _client.publish(contract.T_ACK, json.dumps(ack), qos=1)
    hub.publish("incident", out)
    hub.publish("registry", registry_view())
    threading.Thread(target=_plan_worker, args=(sos["sos_id"],), daemon=True).start()


def on_message(topic, data):
    if store:
        store.add(topic, data)
    if topic == contract.T_SOS:
        handle_sos(data)


def registry_view():
    with lock:
        return copy.deepcopy({k: v for k, v in registry.items() if not k.startswith("_")})


@asynccontextmanager
async def lifespan(app: FastAPI):
    global store, _client
    os.makedirs(config.DATA_DIR, exist_ok=True)
    store = EventStore(os.path.join(config.DATA_DIR, "city.db"))
    hub.bind(asyncio.get_running_loop())
    _client = make_client("resq-city", config.BROKER_HOST, config.BROKER_PORT, [contract.T_SOS], on_message,
                          status_topic="resq/city/console/status")
    yield
    _client.publish("resq/city/console/status", "offline", qos=1, retain=True)
    _client.loop_stop()
    _client.disconnect()


app = FastAPI(title="REsq-mesh city console", lifespan=lifespan)
app.mount("/static", StaticFiles(directory=STATIC), name="static")


@app.get("/")
def index():
    return FileResponse(os.path.join(STATIC, "index.html"))


@app.get("/api/registry")
def api_registry():
    return registry_view()


@app.get("/api/incidents")
def api_incidents():
    with lock:
        return sorted(copy.deepcopy(list(incidents.values())), key=lambda i: -i["received_at"])


@app.get("/api/rejected")
def api_rejected():
    with lock:
        return list(rejected)[::-1]


@app.post("/api/incidents/{sos_id}/resolve")
def api_resolve(sos_id: str):
    with lock:
        inc = incidents.get(sos_id)
        if not inc:
            raise HTTPException(404, "unknown incident")
        if inc["status"] != "resolved":
            ids = {r["id"] for r in inc["triage"]["responders"] if r.get("id")}
            for r in registry["responders"]:
                if r["id"] in ids:
                    r["status"] = "available"
            if inc.get("icu_held"):
                for h in registry["hospitals"]:
                    if h["id"] == inc["icu_held"]:
                        h["icu_free"] += 1
            inc["status"] = "resolved"
            inc["resolved_at"] = time.time()
        out = copy.deepcopy(inc)
    hub.publish("incident", out)
    hub.publish("registry", registry_view())
    return out


@app.post("/api/reset")
def api_reset_demo():
    """Restore the registry and clear incidents between demo runs."""
    global registry
    with lock:
        registry = copy.deepcopy(REGISTRY_SEED)
        incidents.clear()
        rejected.clear()
    hub.publish("reset", {})
    hub.publish("registry", registry_view())
    return {"ok": True}


@app.get("/api/tiles_available")
def tiles_available():
    return {"available": os.path.isdir(TILES) and any(os.scandir(TILES))}


@app.get("/tiles/{z}/{x}/{y}.png")
def tile(z: int, x: int, y: int):
    path = os.path.join(TILES, str(z), str(x), f"{y}.png")
    if os.path.isfile(path):
        return FileResponse(path, media_type="image/png")
    return Response(status_code=404)


@app.websocket("/ws")
async def ws(websocket: WebSocket):
    with lock:
        hello = {"registry": registry_view(), "incidents": api_incidents(), "rejected": list(rejected)[::-1]}
    await hub.serve(websocket, hello)
