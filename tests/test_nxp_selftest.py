"""The board self-test against the real firmware protocol core (host emulator) and a faulty fake."""

import os
import subprocess
import threading
import time
from pathlib import Path

import pytest

from backend.triarch_hub import nxp_selftest
from backend.triarch_hub.nxp_host import open_port

ROOT = Path(__file__).resolve().parents[1]


@pytest.fixture
def fast(monkeypatch):
    monkeypatch.setattr(nxp_selftest, "IDLE_RESYNC_S", 0.0)


@pytest.fixture(scope="module")
def emulator(tmp_path_factory):
    build = tmp_path_factory.mktemp("emu")
    subprocess.run(["make", "-C", str(ROOT / "tests/nxp-connectivity"), f"BUILD={build}", f"{build}/board_emulator"],
                   check=True, capture_output=True)
    return build / "board_emulator"


def test_selftest_passes_against_firmware_core(emulator, fast):
    master, slave = os.openpty()
    proc = subprocess.Popen([str(emulator), "200"], stdin=master, stdout=master)
    fd = open_port(os.ttyname(slave))
    try:
        out = nxp_selftest.run(fd, reply_timeout=0.6, heartbeat_window=1.2)
    finally:
        proc.kill()
        proc.wait()
        os.close(fd)
        os.close(master)
        os.close(slave)
    assert out["ok"], out
    assert [c["check"] for c in out["checks"]] == ["heartbeat", "complete", "missing", "replay", "malformed", "stale", "alive"]
    assert out["model_version"] == "none"
    assert "not measured" in out["fixture"]
    assert all(c["rtt_ms"] is not None for c in out["checks"] if c["check"] in ("complete", "missing", "stale", "alive"))


def test_selftest_fails_a_board_that_answers_replays(fast):
    """A fake that replies to every request (no replay or format checks) must fail."""
    master, slave = os.openpty()
    stop = threading.Event()

    def board():
        buf, n, last = b"", 0, 0.0
        while not stop.is_set():
            if time.time() - last > 0.2:
                os.write(master, f"TRIARCH-NXP/1 {n}\r\n".encode())
                n, last = n + 1, time.time()
            import select

            if select.select([master], [], [], 0.02)[0]:
                try:
                    buf += os.read(master, 512)
                except OSError:
                    return
            while b"\n" in buf:
                line, buf = buf.split(b"\n", 1)
                parts = line.decode().split()
                if parts[:1] == ["TRIARCH-LINK/1"] and len(parts) > 1:
                    os.write(master, f"TRIARCH-PRED/1 {parts[1]} none model_unavailable -1 -1 -1\r\n".encode())

    t = threading.Thread(target=board, daemon=True)
    t.start()
    fd = open_port(os.ttyname(slave))
    try:
        out = nxp_selftest.run(fd, reply_timeout=0.5, heartbeat_window=1.0)
    finally:
        stop.set()
        t.join(2)
        os.close(fd)
        os.close(master)
        os.close(slave)
    by = {c["check"]: c["ok"] for c in out["checks"]}
    assert not out["ok"]
    assert by["heartbeat"] and by["complete"]
    assert not by["missing"] and not by["replay"] and not by["malformed"] and not by["stale"]


def test_check_pred_rules():
    assert nxp_selftest.check_pred("TRIARCH-PRED/1 5 none model_unavailable -1 -1 -1", 5, ("model_unavailable",))[0]
    assert nxp_selftest.check_pred("TRIARCH-PRED/1 5 v1 ready 700 300 900", 5, ("ready",))[0]
    assert not nxp_selftest.check_pred("TRIARCH-PRED/1 5 v1 ready 700 300 1200", 5, ("ready",))[0]
    assert not nxp_selftest.check_pred("TRIARCH-PRED/1 6 none model_unavailable -1 -1 -1", 5, ("model_unavailable",))[0]
    assert not nxp_selftest.check_pred(None, 5, ("insufficient",))[0]
