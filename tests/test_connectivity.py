"""Link-health windows, the NXP wire contract, the serial host and room evidence."""

import os
import shutil
import subprocess
import threading
import time
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from backend.merge_engine.service import app, dispatch_coordinator
from backend.triarch_hub import incidents, linkhealth
from backend.triarch_hub.breathenet_engine import N1, N2
from backend.triarch_hub.database import session
from backend.triarch_hub.security import compute_hmac

ROOT = Path(__file__).resolve().parents[1]


@pytest.fixture
def env(tmp_path, monkeypatch):
    monkeypatch.setenv("TRIARCH_DB", str(tmp_path / "test.db"))
    monkeypatch.setenv("TRIARCH_KEY_1", "test-one")
    monkeypatch.setenv("TRIARCH_KEY_2", "test-two")
    monkeypatch.setenv("OLLAMA_HOST", "http://127.0.0.1:1")
    monkeypatch.delenv("TRIARCH_LEGACY_DEMO", raising=False)
    monkeypatch.delenv("TRIARCH_FAN_MIN_CURRENT_A", raising=False)
    dispatch_coordinator.reset_demo()
    incidents.drill_dispatch.reset_demo()
    return tmp_path


@pytest.fixture
def client(env):
    with TestClient(app) as c:
        yield c


def add(db, node, seq, t, **fields):
    linkhealth.record(db, node, seq, t, t, fields)


# ---- window arithmetic --------------------------------------------------------


def test_counters_window(env):
    with session() as (db, _):
        add(db, N1, 1, 1000, rssi_dbm=-60, rtt_ms=20, tx_attempts=10, tx_fail_streak=0, period_ms=3000)
        add(db, N1, 2, 1030, rssi_dbm=-70, rtt_ms=30, tx_attempts=12, tx_fail_streak=1, period_ms=3000)
        add(db, N1, 3, 1060, rssi_dbm=-80, rtt_ms=50, tx_attempts=16, tx_fail_streak=3, period_ms=3000)
        w = linkhealth.window(db, N1, 1060, 60)
    m = w["metrics"]
    assert w["sample_count"] == 2 and w["status"] == "REPORTING"
    assert m["rssi_dbm"] == -75 and m["rtt_ms"] == 40 and m["jitter_ms"] == 20
    assert m["pdr"] == round(2 / 6, 4) and w["methods"]["pdr"] == "counters"  # 16 - 10 attempts
    assert m["max_loss_burst"] == 3
    # 1000 covers [1000, 1020); 1030 covers [1030, 1050); 1060 is the end.
    assert m["availability"] == round(40 / 60, 4)


def test_period_fallback_and_missing_inputs(env):
    with session() as (db, _):
        for i, t in enumerate([1003, 1006, 1015, 1018]):
            add(db, N2, i + 1, t, period_ms=3000)
        w = linkhealth.window(db, N2, 1020, 20)
    m, how = w["metrics"], w["methods"]
    assert how["pdr"] == "period" and m["pdr"] == round(4 / 6, 4)
    assert m["max_loss_burst"] == 2 and how["max_loss_burst"] == "period"  # 1006 -> 1015 gap = 3 periods
    assert m["rssi_dbm"] is None and m["rtt_ms"] is None and m["jitter_ms"] is None


def test_counter_reset_and_no_data(env):
    with session() as (db, _):
        add(db, N1, 1, 1000, tx_attempts=50)
        add(db, N1, 2, 1010, tx_attempts=3)  # node reboot
        w = linkhealth.window(db, N1, 1020, 60)
        empty = linkhealth.window(db, N2, 1020, 60)
    assert w["metrics"]["pdr"] is None
    assert empty["status"] == "NO_DATA" and all(v is None for v in empty["metrics"].values())


def test_stale_window_keeps_carry_in_availability(env):
    with session() as (db, _):
        add(db, N1, 1, 990, period_ms=5000)
        w = linkhealth.window(db, N1, 1040, 40)
    assert w["status"] == "STALE" and w["sample_count"] == 0
    assert w["metrics"]["availability"] == round(10 / 40, 4)  # 990 fresh until 1010


# ---- NXP wire contract ------------------------------------------------------


def _window(**metrics):
    base = dict(rssi_dbm=-61.5, pdr=0.95, rtt_ms=21.25, jitter_ms=1.5, max_loss_burst=2, availability=1.0)
    base.update(metrics)
    return {"window_start": 1764850000.0, "window_end": 1764850060.0, "sample_count": 20, "metrics": base}


def test_request_line_units_and_sentinels():
    assert linkhealth.request_line(7, _window()) == (
        "TRIARCH-LINK/1 7 1764850000000 1764850060000 20 -61500 950 21250 1500 2 1000"
    )
    line = linkhealth.request_line(8, _window(rtt_ms=None, jitter_ms=None))
    assert line.split()[7:9] == ["-1", "-1"]


@pytest.mark.parametrize(
    "line,state",
    [
        ("TRIARCH-PRED/1 7 none model_unavailable -1 -1 -1", "MODEL_UNAVAILABLE"),
        ("TRIARCH-PRED/1 8 none insufficient -1 -1 -1", "INSUFFICIENT_DATA"),
        ("TRIARCH-PRED/1 9 v1 ready 812 188 640", "UNLABELLED"),
    ],
)
def test_prediction_parser_states(line, state):
    assert linkhealth.parse_prediction(line)["state"] == state


@pytest.mark.parametrize(
    "line",
    [
        "TRIARCH-PRED/1 7 none model_unavailable 5 -1 -1",
        "TRIARCH-PRED/1 7 none ready 1001 0 0",
        "TRIARCH-PRED/1 x none insufficient -1 -1 -1",
        "TRIARCH-PRED/1 7 none maybe -1 -1 -1",
        "TRIARCH-PRED/1 7 none insufficient -1 -1",
        "TRIARCH-NXP/1 7",
    ],
)
def test_prediction_parser_rejects(line):
    assert linkhealth.parse_prediction(line) is None


@pytest.mark.skipif(shutil.which("cc") is None or shutil.which("make") is None, reason="host C compiler not available")
def test_gateway_requests_pass_the_firmware_parser(tmp_path):
    """Request lines from the gateway go through the real NXP C parser and model path."""
    subprocess.run(["make", "-C", str(ROOT / "tests/nxp-connectivity"), f"BUILD={tmp_path}", f"{tmp_path}/golden_runner"],
                   check=True, capture_output=True)
    lines = [
        linkhealth.request_line(1, _window()),
        linkhealth.request_line(2, _window(rssi_dbm=None)),
        linkhealth.request_line(3, _window(pdr=0.0, availability=0.0, max_loss_burst=0)),
    ]
    out = subprocess.run([str(tmp_path / "golden_runner")], input="\n".join(lines) + "\n",
                         capture_output=True, text=True, check=True).stdout.splitlines()
    assert out == [
        "TRIARCH-PRED/1 1 none model_unavailable -1 -1 -1",
        "TRIARCH-PRED/1 2 none insufficient -1 -1 -1",
        "TRIARCH-PRED/1 3 none model_unavailable -1 -1 -1",
    ]
    assert [linkhealth.parse_prediction(x)["state"] for x in out] == ["MODEL_UNAVAILABLE", "INSUFFICIENT_DATA", "MODEL_UNAVAILABLE"]


# ---- serial host against a fake board on a pseudo-terminal -------------------


def test_nxp_host_over_pty(env):
    from backend.triarch_hub import continuity, nxp_host

    now = time.time()
    with session() as (db, _):
        for i in range(5):
            add(db, N1, i + 1, now - 20 + i * 4, rssi_dbm=-60, rtt_ms=20 + i, tx_attempts=i + 1, tx_fail_streak=0, period_ms=4000)
    master, slave = os.openpty()
    device = os.ttyname(slave)
    stop = threading.Event()
    seen = []

    def board():
        buf = b""
        n = 0
        while not stop.is_set():
            os.write(master, f"TRIARCH-NXP/1 {n}\r\n".encode())
            n += 1
            deadline = time.time() + 0.1
            while time.time() < deadline:
                try:
                    import select

                    if select.select([master], [], [], 0.02)[0]:
                        buf += os.read(master, 512)
                except OSError:
                    return
            while b"\n" in buf:
                line, buf = buf.split(b"\n", 1)
                line = line.decode().strip()
                if not line.startswith("TRIARCH-LINK/1"):
                    continue
                seen.append(line)
                rid = line.split()[1]
                if len(seen) == 1:
                    os.write(master, b"TRIARCH-PRED/1 999999 none model_unavailable -1 -1 -1\r\n")  # not ours
                    os.write(master, b"TRIARCH-PRED/1 " + rid.encode() + b" none model_unavailable 4 -1 -1\r\n")  # malformed
                    os.write(master, linkhealth.simulated_nxp(line).encode() + b"\r\n")
                elif len(seen) == 2:
                    pass  # no reply -> timeout
                else:
                    os.write(master, linkhealth.simulated_nxp(line).encode() + b"\r\n")

    t = threading.Thread(target=board, daemon=True)
    t.start()
    host_thread = threading.Thread(
        target=nxp_host.serve,
        args=(device, lambda w: nxp_host.Host(w, period=0.3, timeout=0.5)),
        kwargs={"stop": stop.is_set},
        daemon=True,
    )
    host_thread.start()
    deadline = time.time() + 8
    rows = []
    while time.time() < deadline:
        with session(False, write=False) as (db, _):
            rows = [dict(r) for r in db.execute("SELECT * FROM nxp_predictions ORDER BY id")]
        if len(rows) >= 3 and continuity.status()["status"] == "reporting":
            break
        time.sleep(0.1)
    stop.set()
    host_thread.join(3)
    os.close(master)
    assert continuity.status()["status"] in ("reporting", "stale")
    assert continuity.status()["sequence"] is not None
    states = [r["state"] for r in rows]
    assert states[0] == "MODEL_UNAVAILABLE" and rows[0]["source"] == "hardware"
    assert "NO_RESPONSE" in states and any(r["error"] == "timeout" for r in rows)
    assert all(r["node"] == N1 for r in rows)  # node B had no data, so no request
    assert rows[0]["request_line"] == seen[0] and rows[0]["response_line"].endswith("-1 -1 -1")


# ---- API ---------------------------------------------------------------------


def signed(node, seq, ts, payload, key):
    return {"node": node, "seq": seq, "ts": ts, "payload": payload, "sig": compute_hmac(key, node, seq, ts, payload)}


def test_ingest_accepts_link_fields_and_rejects_bad_ranges(client):
    base = {"mq135": 200, "temp_c": 26, "rh_pct": 50, "flame": False}
    now = time.time()
    ok = dict(base, rssi_dbm=-63, rtt_ms=22.5, tx_attempts=4, tx_fail_streak=0, period_ms=3000, fw="a-0.3", schema_version=1)
    assert client.post("/api/ingest", json=signed(N1, 1, now, ok, "test-one")).status_code == 201
    bad = dict(base, rssi_dbm=12)
    assert client.post("/api/ingest", json=signed(N1, 2, now, bad, "test-one")).status_code == 422
    legacy = dict(base)  # older firmware without link fields still works
    assert client.post("/api/ingest", json=signed(N1, 3, now, legacy, "test-one")).status_code == 201
    w = next(n for n in client.get("/api/connectivity").json()["nodes"] if n["node"] == N1)
    assert w["sample_count"] == 2 and w["metrics"]["rssi_dbm"] == -63 and w["fw"] is None


def test_connectivity_live_is_empty_and_model_unavailable(client):
    d = client.get("/api/connectivity").json()
    assert d["source"] == "hardware" and d["nxp"]["host"] == "not_running"
    assert d["nxp"]["model"]["state"] == "MODEL_UNAVAILABLE"
    assert all(n["status"] == "NO_DATA" and n["prediction"]["last"] is None for n in d["nodes"])
    assert d["failover"]["wan"] == "not_measured"


def test_connectivity_demo_and_weak_link(client):
    client.post("/api/demo/tick?demo=1", json={})
    d = client.get("/api/connectivity?demo=1").json()
    for n in d["nodes"]:
        assert n["status"] == "REPORTING" and n["metrics"]["pdr"] == 1.0
        assert n["prediction"]["last"]["state"] == "MODEL_UNAVAILABLE" and n["prediction"]["last"]["source"] == "simulated"
        assert n["prediction"]["last_valid"] is None
    assert client.post("/api/breathenet/simulate-hazard", json={"scenario": "WEAK_LINK"}).status_code == 200
    weak = client.get("/api/connectivity?demo=1").json()
    for n in weak["nodes"]:
        assert n["metrics"]["pdr"] < 1.0 and n["metrics"]["max_loss_burst"] >= 1
        assert n["metrics"]["rssi_dbm"] < -60


def test_fan_feedback_requires_measured_current(client, monkeypatch):
    client.post("/api/demo/tick?demo=1", json={})
    fan = client.get("/api/evidence?demo=1").json()["fan"]
    assert fan["feedback"] == "MEASURED_UNCLASSIFIED" and fan["threshold_a"] is None
    monkeypatch.setenv("TRIARCH_FAN_MIN_CURRENT_A", "0.3")
    client.post("/api/breathenet/control?demo=1", json={"auto_mode": False, "fan_relay": 1})
    client.post("/api/breathenet/simulate-hazard", json={"scenario": "NORMAL"})
    fan = client.get("/api/evidence?demo=1").json()["fan"]
    assert fan["relay_command"] == 1 and fan["current_a"] == 0.8 and fan["feedback"] == "CURRENT_DETECTED"
    client.post("/api/breathenet/control?demo=1", json={"auto_mode": False, "fan_relay": 0})
    client.post("/api/breathenet/simulate-hazard", json={"scenario": "NORMAL"})
    assert client.get("/api/evidence?demo=1").json()["fan"]["feedback"] == "NO_CURRENT"
    live = client.get("/api/evidence").json()
    assert live["fan"]["feedback"] == "UNAVAILABLE" and live["fan"]["current_a"] is None
    assert live["gps"]["valid"] is False and live["gps"]["lat"] is None


def test_evidence_counts_replays_and_bad_signatures(client):
    now = time.time()
    p = {"mq135": 200, "temp_c": 26, "rh_pct": 50, "flame": False}
    assert client.post("/api/ingest", json=signed(N1, 5, now, p, "test-one")).status_code == 201
    assert client.post("/api/ingest", json=signed(N1, 5, now, p, "test-one")).status_code == 409
    assert client.post("/api/ingest", json=signed(N1, 6, now, p, "wrong-key")).status_code == 401
    i = client.get("/api/evidence").json()["integrity"]
    assert i["replays"] == 1 and i["bad_signatures"] == 1 and i["ledger_valid"]
    assert next(n for n in i["nodes"] if n["node"] == N1)["sig_failures"] == 1
