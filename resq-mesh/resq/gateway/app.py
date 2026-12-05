"""Building gateway (runs on the Arduino UNO Q Linux side).

Listens to every building topic, keeps live state, logs to SQLite, verifies SOS signatures,
checks whether the internet is up, and serves the building dashboard over HTTP + WebSocket.
Run:  python -m resq.gateway
"""
import asyncio
import collections
import logging
import os
import socket
import threading
import time
from contextlib import asynccontextmanager

from fastapi import FastAPI, WebSocket
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from resq import config, contract
from resq.live import EventStore, Hub, make_client
from resq.score import band
from resq.security import verify_sos

log = logging.getLogger("resq.gateway")
STATIC = os.path.join(os.path.dirname(__file__), "static")
B = config.BUILDING_ID
NODE_TIMEOUT_S = 6  # a node with no message for this long is shown as stale


class State:
    def __init__(self):
        self.lock = threading.Lock()
        self.env = None
        self.power = None
        self.people = {"inside": None}
        self.nodes = {n: {"status": "unknown", "last_seen": None} for n in contract.NODES}
        self.alerts = collections.deque(maxlen=50)
        self.sos = collections.OrderedDict()
        self.history = collections.deque(maxlen=900)  # 15 min at 1 Hz
        self.internet = None

    def snapshot(self):
        with self.lock:
            return {
                "building": B,
                "env": self.env,
                "band": band(self.env["score"]) if self.env else None,
                "power": self.power,
                "people": self.people,
                "nodes": self._nodes_view(),
                "alerts": list(self.alerts)[::-1],
                "sos": list(self.sos.values())[::-1][:20],
                "internet": self.internet,
                "server_time": time.time(),
            }

    def _nodes_view(self):
        now = time.time()
        out = {}
        for name, n in self.nodes.items():
            status = n["status"]
            if status == "online" and n["last_seen"] and now - n["last_seen"] > NODE_TIMEOUT_S:
                status = "stale"
            out[name] = {"status": status, "last_seen": n["last_seen"]}
        return out


state = State()
hub = Hub()
store = None
_client = None


def _touch(node):
    n = state.nodes[node]
    n["last_seen"] = time.time()
    if n["status"] in ("unknown", "offline", "stale"):
        n["status"] = "online"


def on_message(topic: str, data):
    if topic == contract.t_env(B) and not contract.valid_environment(data):
        log.warning("Rejected malformed environment frame")
        return
    # Filter before persistence as well as before browser publication.
    if topic == contract.t_people(B) and isinstance(data, dict):
        data = {k: data.get(k) for k in ("inside", "event", "tag_hash", "ts")}
    if store:
        store.add(topic, data)
    if topic == contract.t_env(B) and isinstance(data, dict):
        with state.lock:
            state.env = data
            _touch("esp1")
            state.history.append({"t": time.time(), "score": data.get("score"),
                                  "mq135": data.get("mq135"), "mq3": data.get("mq3"), "temp": data.get("temp")})
        hub.publish("env", {**data, "band": band(int(data.get("score", 0)))})
    elif topic == contract.t_power(B) and isinstance(data, dict):
        with state.lock:
            state.power = data
            _touch("esp2")
        hub.publish("power", data)
    elif topic == contract.t_people(B) and isinstance(data, dict):
        safe = {k: data.get(k) for k in ("inside", "event", "tag_hash", "ts")}  # never store raw UIDs
        with state.lock:
            state.people = safe
            _touch("esp2")
        hub.publish("people", safe)
    elif topic == contract.t_alert(B) and isinstance(data, dict):
        item = {**data, "received_at": time.time()}
        with state.lock:
            state.alerts.append(item)
        hub.publish("alert", item)
    elif topic.startswith(f"resq/{B}/") and topic.endswith("/status"):
        node = topic.split("/")[2]
        if node in state.nodes:
            with state.lock:
                state.nodes[node]["status"] = str(data)
                state.nodes[node]["last_seen"] = time.time()
            hub.publish("nodes", state.snapshot()["nodes"])
    elif topic == contract.T_SOS and isinstance(data, dict) and data.get("bid") == B:
        sid = data.get("sos_id")
        with state.lock:
            entry = state.sos.get(sid)
            if entry is None:
                entry = {"sos_id": sid, "hazard": data.get("hazard"), "severity": data.get("severity"),
                         "first_sent": time.time(), "sends": 0, "verified": verify_sos(data, config.SHARED_KEY),
                         "status": "sent", "ack": None}
                state.sos[sid] = entry
                while len(state.sos) > 50:
                    state.sos.popitem(last=False)
            entry["sends"] += 1
            entry["last_sent"] = time.time()
        hub.publish("sos", dict(entry))
    elif topic == contract.T_ACK and isinstance(data, dict):
        sid = data.get("sos_id")
        with state.lock:
            entry = state.sos.get(sid)
            if entry is None:
                return
            entry["status"] = "acknowledged"
            entry["ack"] = data
            entry["acked_at"] = time.time()
        hub.publish("sos", dict(entry))


def internet_watch(stop: threading.Event):
    while not stop.is_set():
        try:
            with socket.create_connection((config.INTERNET_PROBE_HOST, config.INTERNET_PROBE_PORT), timeout=1.5):
                up = True
        except OSError:
            up = False
        if up != state.internet:
            state.internet = up
            hub.publish("internet", {"online": up})
        stop.wait(5)


async def node_watch():
    """Re-broadcast node status every 2 s so 'stale' shows up even when a node goes silent."""
    while True:
        await asyncio.sleep(2)
        hub.publish("nodes", state.snapshot()["nodes"])


@asynccontextmanager
async def lifespan(app: FastAPI):
    global store, _client
    os.makedirs(config.DATA_DIR, exist_ok=True)
    store = EventStore(os.path.join(config.DATA_DIR, f"gateway_{B}.db"))
    hub.bind(asyncio.get_running_loop())
    stop = threading.Event()
    threading.Thread(target=internet_watch, args=(stop,), daemon=True).start()
    watcher = asyncio.create_task(node_watch())
    _client = make_client(f"resq-gateway-{B}", config.BROKER_HOST, config.BROKER_PORT,
                          [f"resq/{B}/#", contract.T_SOS, contract.T_ACK], on_message,
                          status_topic=f"resq/{B}/gateway/status")
    yield
    watcher.cancel()
    stop.set()
    _client.publish(f"resq/{B}/gateway/status", "offline", qos=1, retain=True)
    _client.loop_stop()
    _client.disconnect()


app = FastAPI(title="REsq-mesh gateway", lifespan=lifespan)
app.mount("/static", StaticFiles(directory=STATIC), name="static")


@app.get("/")
def index():
    return FileResponse(os.path.join(STATIC, "index.html"))


@app.get("/mini")
def mini():
    return FileResponse(os.path.join(STATIC, "mini.html"))


@app.get("/api/state")
def api_state():
    return state.snapshot()


@app.get("/api/history")
def api_history(minutes: int = 5):
    cutoff = time.time() - max(1, min(minutes, 15)) * 60
    with state.lock:
        return [h for h in state.history if h["t"] >= cutoff]


@app.get("/api/events")
def api_events(limit: int = 100):
    return store.recent(max(1, min(limit, 1000)))


@app.post("/api/reset")
def api_reset():
    """Warden reset from the dashboard (same as the physical reset button)."""
    _client.publish(contract.t_cmd(B), '{"cmd":"reset"}', qos=1)
    return {"ok": True}


@app.websocket("/ws")
async def ws(websocket: WebSocket):
    await hub.serve(websocket, state.snapshot())
