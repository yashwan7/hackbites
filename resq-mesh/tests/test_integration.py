"""End-to-end: real Mosquitto + gateway + city console + simulator, over real MQTT and HTTP."""
import os
import shutil
import socket
import subprocess
import sys
import tempfile
import time

import httpx
import pytest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
pytestmark = pytest.mark.skipif(shutil.which("mosquitto") is None, reason="mosquitto not installed")


def free_port():
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def wait_http(url, timeout=15):
    end = time.time() + timeout
    while time.time() < end:
        try:
            if httpx.get(url, timeout=1).status_code == 200:
                return
        except httpx.HTTPError:
            pass
        time.sleep(0.3)
    raise RuntimeError(f"{url} did not come up")


@pytest.fixture(scope="module")
def stack():
    tmp = tempfile.mkdtemp()
    mport, gport, cport = free_port(), free_port(), free_port()
    conf = os.path.join(tmp, "m.conf")
    with open(conf, "w") as f:
        f.write(f"listener {mport} 127.0.0.1\nallow_anonymous true\npersistence false\n")
    # Isolate from a developer's real broker, keys, proxies and deployment settings.
    env = {k: os.environ[k] for k in ("PATH", "HOME", "TMPDIR", "SYSTEMROOT") if k in os.environ}
    env.update({"RESQ_BROKER": "127.0.0.1", "RESQ_BROKER_PORT": str(mport),
                "RESQ_BIND_HOST": "127.0.0.1", "RESQ_GATEWAY_PORT": str(gport),
                "RESQ_CITY_PORT": str(cport), "RESQ_DATA_DIR": tmp,
                "RESQ_KEY": "integration-test-fixture", "RESQ_OLLAMA_URL": "http://127.0.0.1:9",
                "RESQ_PROBE_HOST": "127.0.0.1", "RESQ_PROBE_PORT": "9",
                "RESQ_OLLAMA_TIMEOUT": "1", "RESQ_REPLAY_WINDOW": "3", "PYTHONPATH": ROOT})
    procs, logs = [], []
    try:
        logs.append(open(os.path.join(tmp, "broker.log"), "w"))
        broker = subprocess.Popen(["mosquitto", "-c", conf], stdout=logs[-1], stderr=subprocess.STDOUT)
        procs.append(broker)
        deadline = time.monotonic() + 15
        while True:
            if broker.poll() is not None or time.monotonic() > deadline:
                raise RuntimeError("Broker failed: " + open(os.path.join(tmp, "broker.log")).read())
            try:
                with socket.create_connection(("127.0.0.1", mport), timeout=0.2):
                    break
            except OSError:
                time.sleep(0.1)
        for mod in ("resq.gateway", "resq.city"):
            logs.append(open(os.path.join(tmp, mod + ".log"), "w"))
            procs.append(subprocess.Popen([sys.executable, "-m", mod], env=env, cwd=ROOT,
                                          stdout=logs[-1], stderr=subprocess.STDOUT))
        wait_http(f"http://127.0.0.1:{gport}/api/state")
        wait_http(f"http://127.0.0.1:{cport}/api/registry")
        time.sleep(1)
        yield {"env": env, "g": f"http://127.0.0.1:{gport}", "c": f"http://127.0.0.1:{cport}", "tmp": tmp}
    finally:
        for proc in procs[::-1]:
            proc.terminate()
            try:
                proc.wait(8)
            except subprocess.TimeoutExpired:
                proc.kill()
                proc.wait(3)
        for log in logs:
            log.close()


def test_fire_sos_end_to_end(stack):
    r = subprocess.run([sys.executable, "-m", "resq.sim", "--script", "quick"], env=stack["env"], cwd=ROOT,
                       capture_output=True, text=True, timeout=60)
    assert r.returncode == 0, r.stdout + r.stderr
    assert "PASS" in r.stdout
    time.sleep(2.5)  # planner fallback runs in the background

    incidents = httpx.get(stack["c"] + "/api/incidents").json()
    assert len(incidents) == 1
    inc = incidents[0]
    assert inc["hazard"] == "fire" and inc["severity"] == 3 and inc["inside"] == 3
    assert inc["triage"]["hospital"]["chosen"]["burns_unit"] is True
    assert inc["plan_source"] == "rules" and inc["plan"]

    reasons = [x["reason"] for x in httpx.get(stack["c"] + "/api/rejected").json()]
    assert any("HMAC" in x for x in reasons), reasons
    assert any("replay" in x for x in reasons), reasons

    reg = httpx.get(stack["c"] + "/api/registry").json()
    busy = {x["id"] for x in reg["responders"] if x["status"] == "busy"}
    assert busy == set(inc["triage"]["responders"][i]["id"] for i in range(2))

    st = httpx.get(stack["g"] + "/api/state").json()
    assert st["env"] is not None and st["people"]["inside"] == 3
    acked = [s for s in st["sos"] if s["sos_id"] == inc["sos_id"]]
    assert acked and acked[0]["status"] == "acknowledged" and acked[0]["verified"] is True
    assert any(a["level"] == 3 for a in st["alerts"])

    # resolve frees responders and the held ICU bed
    held = inc["icu_held"]
    before = next(h for h in reg["hospitals"] if h["id"] == held)["icu_free"]
    httpx.post(stack["c"] + f"/api/incidents/{inc['sos_id']}/resolve")
    reg2 = httpx.get(stack["c"] + "/api/registry").json()
    assert all(x["status"] == "available" for x in reg2["responders"])
    assert next(h for h in reg2["hospitals"] if h["id"] == held)["icu_free"] == before + 1


def test_pages_and_websocket(stack):
    for url in (stack["g"] + "/", stack["g"] + "/mini", stack["c"] + "/",
                stack["g"] + "/static/vendor/chart.umd.min.js", stack["c"] + "/static/vendor/leaflet/leaflet.js"):
        assert httpx.get(url).status_code == 200, url
    from websockets.sync.client import connect
    with connect(stack["g"].replace("http", "ws") + "/ws") as ws:
        assert '"hello"' in ws.recv(timeout=5)
    with connect(stack["c"].replace("http", "ws") + "/ws") as ws:
        assert '"hello"' in ws.recv(timeout=5)
