"""Deterministic tests for TRIARCH measured DC energy intervals and trial comparisons."""

import time

import pytest
from fastapi.testclient import TestClient

from backend.merge_engine.service import app, dispatch_coordinator, merge_engine
from backend.triarch_hub import carbon, routes, station
from backend.triarch_hub.breathenet_engine import N2
from backend.triarch_hub.database import session
from backend.triarch_hub.security import compute_hmac


@pytest.fixture
def client(tmp_path, monkeypatch):
    monkeypatch.setenv("TRIARCH_DB", str(tmp_path / "energy.db"))
    monkeypatch.setenv("TRIARCH_KEY_1", "energy-test-1")
    monkeypatch.setenv("TRIARCH_KEY_2", "energy-test-2")
    monkeypatch.setenv("OLLAMA_HOST", "http://127.0.0.1:1")
    monkeypatch.delenv("TRIARCH_LEGACY_DEMO", raising=False)
    for name, empty in [
        ("patient_baselines", {}),
        ("processed_signatures", {}),
        ("medication_history", {}),
        ("incident_timeline", []),
    ]:
        monkeypatch.setattr(merge_engine, name, empty)
    dispatch_coordinator.reset_demo()
    with TestClient(app) as c:
        yield c
    dispatch_coordinator.reset_demo()


def n2_packet(seq, ts, **changes):
    payload = {
        "mq3": 180,
        "mq3_base": 180,
        "sound_rms": 10,
        "sound_rms_base": 10,
        "voltage_v": 12.0,
        "current_a": 0.1,
        "dc": True,
        "meter_ok": True,
    }
    payload.update(changes)
    sig = compute_hmac("energy-test-2", N2, seq, ts, payload)
    return {"node": N2, "seq": seq, "ts": ts, "payload": payload, "sig": sig}


def send_n2(client, seq, ts, **changes):
    res = client.post("/api/ingest", json=n2_packet(seq, ts, **changes))
    assert res.status_code == 201, res.text
    return res.json()


def test_empty_db_station_payload(client):
    res = client.get("/api/station")
    assert res.status_code == 200
    assert res.headers.get("cache-control") == "no-store"
    body = res.json()
    assert body["source"] == "hardware"
    assert body["energy"] == {
        "wh": None,
        "seconds": None,
        "power_w": None,
        "meter_ts": None,
        "runs": [],
        "comparison": {
            "status": "no_pair",
            "baseline_id": None,
            "optimized_id": None,
        },
        "comparison_wh": None,
    }


def test_single_sample_and_measured_zero(client):
    t0 = int(time.time()) - 10
    send_n2(client, 1, t0, current_a=0.0, voltage_v=12.0)
    e1 = client.get("/api/station").json()["energy"]
    assert e1["power_w"] == 0.0
    assert e1["meter_ts"] == float(t0)
    assert e1["wh"] is None
    assert e1["seconds"] is None

    send_n2(client, 2, t0 + 5, current_a=0.0, voltage_v=12.0)
    e2 = client.get("/api/station").json()["energy"]
    assert e2["power_w"] == 0.0
    assert e2["wh"] == 0.0
    assert e2["seconds"] == 5.0


def test_deterministic_unequal_durations_example(client, monkeypatch):
    """Hand-checkable example matching ENERGY_EVIDENCE.md:
    Baseline (id=1, window 1000..1040, elapsed=40s):
      - 1000 -> 1015 (15s @ 2.0W) + 1015 -> 1030 (15s @ 2.0W)
      Total: 30s, 60/3600 Wh, mean_w = 2.0W, coverage = 30/40 = 0.75
    Optimized (id=2, window 1050..1080, elapsed=30s):
      - 1050 -> 1065 (15s @ 1.0W)
      Total: 15s, 15/3600 Wh, mean_w = 1.0W, coverage = 15/30 = 0.50
    Comparison: (2.0 - 1.0) * 15 / 3600 = 15/3600 = 0.00416667 Wh.
    """
    boundaries = iter([1000.0, 1040.0, 1050.0, 1080.0])
    monkeypatch.setattr("backend.triarch_hub.routes.trial_time", lambda _: next(boundaries))

    assert client.post("/api/runs/start", json={"mode": "baseline"}).status_code == 200
    for seq, ts in enumerate([1000.0, 1015.0, 1030.0], 1):
        send_n2(client, seq, ts, voltage_v=10.0, current_a=0.2)
    assert client.post("/api/runs/stop").status_code == 200

    assert client.post("/api/runs/start", json={"mode": "optimized"}).status_code == 200
    for seq, ts in enumerate([1050.0, 1065.0], 4):
        send_n2(client, seq, ts, voltage_v=10.0, current_a=0.1)
    monkeypatch.setattr(station.time, "time", lambda: 1075.0)
    assert client.get("/api/station").json()["energy"]["power_w"] == pytest.approx(1.0)
    assert client.post("/api/runs/stop").status_code == 200

    e = client.get("/api/station").json()["energy"]
    assert e["seconds"] == pytest.approx(45.0)
    assert e["wh"] == pytest.approx(75.0 / 3600.0)
    assert e["power_w"] is None
    assert e["meter_ts"] is None
    assert e["comparison"] == {
        "status": "available",
        "baseline_id": 1,
        "optimized_id": 2,
    }
    assert e["comparison_wh"] == pytest.approx(15.0 / 3600.0)

    opt_run, base_run = e["runs"][0], e["runs"][1]
    assert base_run["id"] == 1
    assert base_run["elapsed_s"] == pytest.approx(40.0)
    assert base_run["seconds"] == pytest.approx(30.0)
    assert base_run["coverage_fraction"] == pytest.approx(0.75)
    assert base_run["mean_w"] == pytest.approx(2.0)

    assert opt_run["id"] == 2
    assert opt_run["elapsed_s"] == pytest.approx(30.0)
    assert opt_run["seconds"] == pytest.approx(15.0)
    assert opt_run["coverage_fraction"] == pytest.approx(0.50)
    assert opt_run["mean_w"] == pytest.approx(1.0)


def test_invalid_and_missing_evidence_breaks_continuity(client):
    t0 = int(time.time()) - 40
    send_n2(client, 1, t0, current_a=0.1)
    send_n2(client, 2, t0 + 4, meter_ok=False)
    e_bad = client.get("/api/station").json()["energy"]
    assert e_bad["power_w"] is None and e_bad["meter_ts"] is None
    assert e_bad["seconds"] is None

    # Valid sample at t0+10 is within 15s of t0, but must NOT bridge across the invalid sample
    send_n2(client, 3, t0 + 10, current_a=0.1)
    assert client.get("/api/station").json()["energy"]["seconds"] is None

    # Next valid sample at t0+14 integrates only [t0+10, t0+14]
    send_n2(client, 4, t0 + 14, current_a=0.1)
    assert client.get("/api/station").json()["energy"]["seconds"] == pytest.approx(4.0)

    with session() as (db, s):
        for bad in [
            {"voltage_v": float("nan"), "current_a": 0.1, "dc": True, "meter_ok": True},
            {"voltage_v": 12.0, "current_a": float("inf"), "dc": True, "meter_ok": True},
            {"voltage_v": True, "current_a": 0.1, "dc": True, "meter_ok": True},
            {"voltage_v": 12.0, "current_a": False, "dc": True, "meter_ok": True},
            {"voltage_v": 0.0, "current_a": 0.1, "dc": True, "meter_ok": True},
            {"voltage_v": 12.0, "current_a": -0.1, "dc": True, "meter_ok": True},
            {"voltage_v": 12.0, "current_a": 0.1, "dc": False, "meter_ok": True},
            {"voltage_v": 12.0, "current_a": 0.1, "dc": True, "meter_ok": True, "ready": False},
        ]:
            carbon.measure(db, s, {"voltage_v": 12.0, "current_a": 0.1, "dc": True, "meter_ok": True}, t0 + 16)
            assert "meter" in s
            carbon.measure(db, s, bad, t0 + 18)
            assert "meter" not in s


def test_exactly_15s_included_and_longer_gaps_excluded(client):
    t0 = int(time.time()) - 50
    send_n2(client, 1, t0, current_a=0.1)
    send_n2(client, 2, t0 + 15.0, current_a=0.1)
    assert client.get("/api/station").json()["energy"]["seconds"] == pytest.approx(15.0)

    send_n2(client, 3, t0 + 30.001, current_a=0.1)
    assert client.get("/api/station").json()["energy"]["seconds"] == pytest.approx(15.0)

    send_n2(client, 4, t0 + 35.001, current_a=0.1)
    assert client.get("/api/station").json()["energy"]["seconds"] == pytest.approx(20.0)


def test_duplicates_ignored_and_not_double_counted(client):
    t0 = int(time.time()) - 20
    p1 = n2_packet(1, t0, current_a=0.1)
    p2 = n2_packet(2, t0 + 5, current_a=0.1)
    assert client.post("/api/ingest", json=p1).status_code == 201
    assert client.post("/api/ingest", json=p2).status_code == 201
    assert client.post("/api/ingest", json=p2).status_code == 409

    with session() as (db, s):
        valid = {"voltage_v": 12.0, "current_a": 0.1, "dc": True, "meter_ok": True, "ready": True}
        carbon.measure(db, s, valid, t0 + 5)
        carbon.measure(db, s, valid, t0 + 2)
        assert s["meter"]["ts"] == float(t0 + 5)
        s["meter"]["ts"] = float(t0)
        carbon.measure(db, s, valid, t0 + 5)
        assert db.execute("SELECT count(*) FROM dc_intervals").fetchone()[0] == 1


def test_delayed_batch_prevents_cross_run_attribution_and_preserves_total_coverage(client, monkeypatch):
    now = int(time.time())
    boundaries = iter([now - 35, now - 20, now - 10, now])
    monkeypatch.setattr("backend.triarch_hub.routes.trial_time", lambda _: next(boundaries))

    assert client.post("/api/runs/start", json={"mode": "baseline"}).status_code == 200
    assert client.post("/api/runs/stop").status_code == 200
    assert client.post("/api/runs/start", json={"mode": "optimized"}).status_code == 200

    # Delayed buffered packets cover pre-run-2, straddling start=now-10, and inside run 2
    batch = [
        n2_packet(1, now - 30, current_a=0.1),
        n2_packet(2, now - 25, current_a=0.1),
        n2_packet(3, now - 17, current_a=0.1),
        n2_packet(4, now - 5, current_a=0.05),
        n2_packet(5, now, current_a=0.05),
    ]
    res = client.post("/api/ingest/batch", json={"packets": batch})
    assert res.status_code == 200
    assert res.json()["accepted"] == 5

    assert client.post("/api/runs/stop").status_code == 200
    e = client.get("/api/station").json()["energy"]
    assert e["seconds"] == pytest.approx(30.0)
    opt_run, base_run = e["runs"][0], e["runs"][1]
    assert opt_run["id"] == 2 and opt_run["seconds"] == pytest.approx(5.0)
    assert opt_run["coverage_fraction"] == pytest.approx(0.5)
    assert base_run["id"] == 1 and base_run["seconds"] is None
    assert base_run["coverage_fraction"] is None
    assert e["comparison"] == {"status": "insufficient_data", "baseline_id": 1, "optimized_id": 2}
    assert e["comparison_wh"] is None


def test_run_states_reversed_incomplete_tie_and_increase(client, monkeypatch):
    now = time.time() - 100
    boundaries = iter([now, now + 10, now + 20, now + 30, now + 40, now + 50, now + 60, now + 70])
    monkeypatch.setattr("backend.triarch_hub.routes.trial_time", lambda _: next(boundaries))

    # Single completed run -> no_pair
    assert client.post("/api/runs/start", json={"mode": "baseline"}).status_code == 200
    send_n2(client, 1, now, current_a=0.1)
    send_n2(client, 2, now + 5, current_a=0.1)
    assert client.post("/api/runs/stop").status_code == 200
    e1 = client.get("/api/station").json()["energy"]
    assert e1["comparison"] == {"status": "no_pair", "baseline_id": None, "optimized_id": None}
    assert e1["comparison_wh"] is None

    # Open optimized run -> in_progress with both IDs
    assert client.post("/api/runs/start", json={"mode": "optimized"}).status_code == 200
    e2 = client.get("/api/station").json()["energy"]
    assert e2["comparison"] == {"status": "in_progress", "baseline_id": 1, "optimized_id": 2}
    assert e2["comparison_wh"] is None

    # Genuine tie -> comparison_wh == 0.0
    send_n2(client, 3, now + 20, current_a=0.1)
    send_n2(client, 4, now + 25, current_a=0.1)
    assert client.post("/api/runs/stop").status_code == 200
    e3 = client.get("/api/station").json()["energy"]
    assert e3["comparison"] == {"status": "available", "baseline_id": 1, "optimized_id": 2}
    assert e3["comparison_wh"] == 0.0

    # Reversed order (new baseline after optimized) -> no_pair
    assert client.post("/api/runs/start", json={"mode": "baseline"}).status_code == 200
    send_n2(client, 5, now + 40, current_a=0.1)
    send_n2(client, 6, now + 45, current_a=0.1)
    assert client.post("/api/runs/stop").status_code == 200
    e4 = client.get("/api/station").json()["energy"]
    assert e4["comparison"] == {"status": "no_pair", "baseline_id": None, "optimized_id": None}
    assert e4["comparison_wh"] is None

    # Extra consumption in subsequent optimized -> negative comparison_wh
    assert client.post("/api/runs/start", json={"mode": "optimized"}).status_code == 200
    send_n2(client, 7, now + 60, current_a=0.2)
    send_n2(client, 8, now + 65, current_a=0.2)
    assert client.post("/api/runs/stop").status_code == 200
    e5 = client.get("/api/station").json()["energy"]
    assert e5["comparison"] == {"status": "available", "baseline_id": 3, "optimized_id": 4}
    assert e5["comparison_wh"] == pytest.approx((1.2 - 2.4) * 5.0 / 3600.0)


def test_inconsistent_timing_and_old_records_without_dc_intervals(client):
    # Inverted boundaries (stop < start) -> null elapsed_s & coverage, withheld comparison
    with session() as (db, _):
        db.execute("INSERT INTO runs VALUES(1,'baseline',1020.0,1000.0)")
        db.execute("INSERT INTO dc_intervals(ts,run_id,seconds,wh) VALUES(1010.0,1,5.0,0.01)")
        db.execute("INSERT INTO runs VALUES(2,'optimized',1030.0,1040.0)")
        db.execute("INSERT INTO dc_intervals(ts,run_id,seconds,wh) VALUES(1035.0,2,5.0,0.005)")
    e1 = client.get("/api/station").json()["energy"]
    assert e1["runs"][1]["elapsed_s"] is None
    assert e1["runs"][1]["coverage_fraction"] is None
    assert e1["comparison"] == {"status": "insufficient_data", "baseline_id": 1, "optimized_id": 2}
    assert e1["comparison_wh"] is None

    # Zero elapsed boundary -> coverage_fraction null, withheld comparison
    with session() as (db, _):
        db.execute("UPDATE runs SET start=1000.0, stop=1000.0 WHERE id=1")
    e2 = client.get("/api/station").json()["energy"]
    assert e2["runs"][1]["elapsed_s"] == 0.0
    assert e2["runs"][1]["coverage_fraction"] is None
    assert e2["comparison_wh"] is None

    # Overlapping pair (base.stop > trial.start) -> insufficient_data
    with session() as (db, _):
        db.execute("UPDATE runs SET start=1000.0, stop=1035.0 WHERE id=1")
    e_overlap = client.get("/api/station").json()["energy"]
    assert e_overlap["comparison"] == {"status": "insufficient_data", "baseline_id": 1, "optimized_id": 2}
    assert e_overlap["comparison_wh"] is None

    # Corrupt DB interval (>15s) -> excluded from totals/run and comparison withheld
    with session() as (db, _):
        db.execute("UPDATE runs SET start=1000.0, stop=1020.0 WHERE id=1")
        db.execute("INSERT INTO dc_intervals(ts,run_id,seconds,wh) VALUES(1015.0,1,20.0,0.05)")
    e3 = client.get("/api/station").json()["energy"]
    assert e3["runs"][1]["seconds"] is None
    assert e3["runs"][1]["coverage_fraction"] is None
    assert e3["comparison_wh"] is None

    # Legacy emissions-only runs without dc_intervals never produce energy/comparisons
    with session() as (db, _):
        db.execute("DELETE FROM dc_intervals")
        db.execute("DELETE FROM runs")
        db.execute("DELETE FROM emissions")
        db.execute("INSERT INTO runs VALUES(10,'baseline',1000.0,1010.0)")
        db.execute("INSERT INTO runs VALUES(11,'optimized',1020.0,1030.0)")
        db.execute("INSERT INTO emissions VALUES(NULL,1005.0,10,40.0,5.0,0.0001,0,0,0)")
        db.execute("INSERT INTO emissions VALUES(NULL,1025.0,11,20.0,5.0,0.00005,0,0,0)")
    e4 = client.get("/api/station").json()["energy"]
    assert e4["wh"] is None and e4["seconds"] is None
    assert e4["runs"][0]["mean_w"] is None and e4["runs"][0]["coverage_fraction"] is None
    assert e4["comparison"] == {"status": "insufficient_data", "baseline_id": 10, "optimized_id": 11}
    assert e4["comparison_wh"] is None


def test_stale_current_power_restart_and_device_drill_isolation(client, monkeypatch):
    now = time.time()
    real_trial_time = routes.trial_time
    boundaries = iter([now - 30, now - 20, now - 15, now - 5])
    monkeypatch.setattr("backend.triarch_hub.routes.trial_time", lambda _: next(boundaries))

    assert client.post("/api/runs/start", json={"mode": "baseline"}).status_code == 200
    send_n2(client, 1, now - 28, current_a=0.1)
    send_n2(client, 2, now - 23, current_a=0.1)
    assert client.post("/api/runs/stop").status_code == 200

    assert client.post("/api/runs/start", json={"mode": "optimized"}).status_code == 200
    send_n2(client, 3, now - 12, current_a=0.05)
    send_n2(client, 4, now - 7, current_a=0.05)
    assert client.post("/api/runs/stop").status_code == 200
    # runs/stop clears the interval anchor; a new live sample restores instantaneous power_w
    send_n2(client, 5, now - 4, current_a=0.05)

    fresh_energy = client.get("/api/station").json()["energy"]
    assert fresh_energy["power_w"] == pytest.approx(0.6)
    assert fresh_energy["meter_ts"] == pytest.approx(now - 4)

    with session() as (_, s):
        s["meter"]["ts"] = now - 25
    stale_energy = client.get("/api/station").json()["energy"]
    assert stale_energy["power_w"] is None
    assert stale_energy["meter_ts"] == pytest.approx(now - 25)
    assert stale_energy["comparison"] == {"status": "available", "baseline_id": 1, "optimized_id": 2}
    assert stale_energy["comparison_wh"] == pytest.approx((1.2 - 0.6) * 5.0 / 3600.0)

    # Restore real trial_time without undoing client fixture env vars
    monkeypatch.setattr("backend.triarch_hub.routes.trial_time", real_trial_time)
    assert client.post("/api/demo/tick").status_code == 200
    assert client.post("/api/runs/start?demo=1", json={"mode": "baseline"}).status_code == 200
    assert client.post("/api/breathenet/simulate-hazard", json={"scenario": "SMOKE"}).status_code == 200
    assert client.post("/api/runs/stop?demo=1").status_code == 200

    with TestClient(app) as restarted:
        hw = restarted.get("/api/station").json()
        sim = restarted.get("/api/station?demo=1").json()
        assert hw["source"] == "hardware"
        assert sim["source"] == "simulated"
        assert hw["energy"]["comparison"] == {"status": "available", "baseline_id": 1, "optimized_id": 2}
        assert hw["energy"]["comparison_wh"] == pytest.approx((1.2 - 0.6) * 5.0 / 3600.0)
        assert len(hw["energy"]["runs"]) == 2
        assert len(sim["energy"]["runs"]) == 1
        assert sim["energy"]["runs"][0]["elapsed_s"] == pytest.approx(15.0)
        assert sim["energy"]["runs"][0]["seconds"] == pytest.approx(10.0)
        assert sim["energy"]["runs"][0]["coverage_fraction"] == pytest.approx(10.0 / 15.0)
        assert sim["energy"]["comparison"] == {"status": "no_pair", "baseline_id": None, "optimized_id": None}
