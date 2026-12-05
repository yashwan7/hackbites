"""Integration tests use disposable databases and never contact emergency services."""

import hashlib
import hmac
import json
import re
import time
from sqlite3 import OperationalError

import pytest
from fastapi.testclient import TestClient

from backend.merge_engine.capsule_security import verify_capsule
from backend.merge_engine.service import app, dispatch_coordinator, merge_engine
from backend.triarch_hub import incident_archive, incidents
from backend.triarch_hub.breathenet_engine import N1, N2, score_room
from backend.triarch_hub.database import session
from backend.triarch_hub.security import compute_hmac


@pytest.fixture
def client(tmp_path, monkeypatch):
    monkeypatch.setenv("TRIARCH_DB", str(tmp_path / "test.db"))
    monkeypatch.setenv("TRIARCH_KEY_1", "test-one")
    monkeypatch.setenv("TRIARCH_KEY_2", "test-two")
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


def packet(node, seq, ts, **changes):
    p = (
        {
            "mq135": 200,
            "mq135_base": 200,
            "temp_c": 26,
            "rh_pct": 50,
            "ldr_pct": 65,
            "flame": False,
        }
        if node == N1
        else {
            "mq3": 180,
            "mq3_base": 180,
            "current_a": 0.2,
            "voltage_v": 12,
            "dc": True,
            "meter_ok": True,
            "sound_rms": 0,
            "sound_rms_base": 0,
        }
    )
    p.update(changes)
    key = "test-one" if node == N1 else "test-two"
    return {
        "node": node,
        "seq": seq,
        "ts": ts,
        "payload": p,
        "sig": compute_hmac(key, node, seq, ts, p),
    }


def send(c, *args, **kw):
    r = c.post("/api/ingest", json=packet(*args, **kw))
    assert r.status_code == 201, r.text
    return r.json()


def test_score_boundaries_and_baselines():
    assert score_room({"mq135": 230, "mq3": 75}, {"mq135": 300, "mq3": 75})[:2] == (
        100,
        "OPTIMAL",
    )
    assert score_room({"mq135": 400}, {})[:2] == (55, "DEGRADED_AIR")
    assert score_room({"mq3": 501}, {})[:2] == (75, "CRITICAL_GAS")
    assert score_room({"flame": True}, {})[:2] == (10, "CRITICAL_FIRE")
    assert (
        score_room({"mq135": 400, "mq3": 350, "temp_c": 45, "sound_rms": 300}, {})[0]
        == 0
    )


def test_wire_compatibility():
    body = {"z": 2, "a": "air"}
    msg = b'node_breathe_1|7|100.125|{"a":"air","z":2}'
    assert (
        compute_hmac("key", N1, 7, 100.125, body)
        == hmac.new(b"key", msg, hashlib.sha256).hexdigest()
    )


def test_auth_replay_and_tamper_copy(client):
    t = int(time.time())
    p = packet(N1, 1, t)
    assert client.post("/api/ingest", json=p).status_code == 201
    assert client.post("/api/ingest", json=p).status_code == 409
    p["payload"]["mq135"] += 1
    assert client.post("/api/ingest", json=p).status_code == 401
    assert client.get("/api/devices").json()[0]["sig_failures"] == 1
    record = client.get("/api/ledger/records").json()[0]
    assert record["sig_ok"] == 0
    pristine = client.get("/api/ledger/verify").json()
    assert pristine["valid"]
    client.post("/api/ledger/tamper_demo")
    changed = client.get("/api/ledger/verify").json()
    assert not changed["valid"] and changed["tampered_record_id"] == record["id"]
    assert client.post("/api/ledger/tamper_demo").json() == pristine
    with session() as (db, _):
        db.execute("UPDATE readings SET payload_json='{}' WHERE id=1")
    assert client.get("/api/ledger/verify").json()["tampered_record_id"] == 1


def test_signed_sos_websocket_badge_and_restart(client):
    t = int(time.time()) - 6
    with session() as (db, _):
        db.executemany(
            "INSERT INTO rfid_badges VALUES(?,?,?,?,'','A',0)",
            [("01", "RESIDENT", "Test", "O+"), ("02", "RESPONDER", "Warden", "")],
        )
    send(client, N1, 1, t, flame=True)
    send(client, N2, 1, t, lat=12.935, lng=77.622, gps_fix="GPS")
    assert client.get("/api/breathenet/status").json()["incident"] is None
    with client.websocket_connect("/ws") as ws:
        assert ws.receive_json()["type"] == "INIT_STATE"
        result = send(client, N1, 2, t + 5, flame=True)
        assert result["cmd"]["hold"] and result["score"] <= 10
        assert ws.receive_json()["type"] == "SOS_TRIGGERED"
    case = client.get("/api/patients").json()[0]
    cap = case["capsule"]
    assert (
        case["triage_badge"] == "RED"
        and verify_capsule(cap)[1]
        and cap["vitals"]["spo2"] is None
    )
    assert cap["gps"]["lng"] == 77.622
    assert (
        client.get("/api/dispatch/state").json()["active_emergency"]["patient_id"]
        == cap["patient_id"]
    )
    send(client, N1, 3, t + 6, flame=True, uid="01")
    assert len(client.get("/api/patients").json()) == 1
    room = client.get("/api/breathenet/status").json()
    assert (
        room["incident"]["blood_group"] == "O+"
        and verify_capsule(room["incident"]["capsule"])[1]
    )
    assert (
        client.get("/api/patients/" + cap["patient_id"]).json()["evaluation"][
            "protocol_mode"
        ]
        == "ACUTE_STABILIZATION"
    )
    ack = lambda: client.post("/api/breathenet/rfid-scan", json={"uid": "02"})
    assert ack().status_code == 200
    assert ack().status_code == 409
    send(client, N1, 4, t + 7)
    assert ack().status_code == 409
    assert (
        client.post(
            "/api/breathenet/rfid-scan", json={"uid": "02", "reset": True}
        ).json()["action"]
        == "ALARM_RESET"
    )
    assert client.get("/api/patients").json() == []


def test_batch_sorted_gaps_and_stale(client):
    t = int(time.time()) - 120
    packets = [
        packet(N2, 3, t + 60),
        packet(N2, 2, t + 5),
        packet(N2, 1, t),
        packet(N2, 1, t),
    ]
    r = client.post("/api/ingest/batch", json={"packets": packets}).json()
    assert (r["accepted"], r["rejected"]) == (3, 1)
    assert client.get("/api/breathenet/status").json()["hazard_state"] == "STALE"
    c = client.get("/api/carbon/summary").json()
    assert c["kwh_used"] == pytest.approx(12 * 0.2 * 5 / 3600000)
    assert c["co2_avoided_kg"] == 0  # no measured baseline


def test_control_hysteresis_and_instant_panic(client):
    t = int(time.time()) - 15
    send(client, N1, 1, t, mq135=600)
    assert send(client, N2, 1, t)["cmd"]["fan_relay"] == 1
    for i in range(2, 5):
        send(client, N1, i, t + 5 * (i - 1))
        assert send(client, N2, i, t + 5 * (i - 1))["cmd"]["fan_relay"] == int(i < 4)
    assert client.post("/api/breathenet/calibrate").status_code == 200
    assert (
        client.post("/api/breathenet/control", json={"servo_angle": 35}).status_code
        == 409
    )
    assert send(client, N2, 5, t + 16, sos=True)["alarm"]


def test_drill_isolation_dispatch_fallback_and_restore(client):
    client.post("/api/demo/tick")
    r = client.post(
        "/api/breathenet/simulate-hazard", json={"scenario": "SMOKE"}
    ).json()
    assert (
        r["cmd"]["fan_relay"] == 1
        and r["cmd"]["servo_angle"] == 90
        and r["incident"]["source"] == "simulated"
    )
    assert not client.get("/api/patients").json()
    assert client.get("/api/carbon/wallet").json()["total_credits"] == 0
    assert client.get("/api/breathenet/status").json()["hazard_state"] == "WAITING"
    o = client.get("/api/overview?demo=1").json()
    unit = o["dispatch"]["active_offers"][0]["ambulance_id"]
    assert client.post(
        "/api/response/assign?demo=1", json={"ambulance_id": unit}
    ).json()["success"]
    assert (
        client.post(
            "/api/response/assign?demo=1", json={"ambulance_id": unit}
        ).status_code
        == 409
    )
    incidents.drill_dispatch.reset_demo()
    with TestClient(app) as other:
        assert (
            other.get("/api/overview?demo=1").json()["dispatch"]["active_emergency"][
                "assigned_ambulance_id"
            ]
            == unit
        )
    for offline in (False, True):
        client.post("/api/resilience/toggle?demo=1", json={"offline": offline})
        result = client.post(
            "/api/copilot/ask?demo=1", json={"question": "SOS status?"}
        ).json()
        assert (
            result["evaluation_source"] == "deterministic_local"
            and "SMOKE_GAS_EXPOSURE" in result["answer"]
        )


def test_wallet_receipts_and_projection(client):
    client.post("/api/demo/tick")
    w = client.get("/api/carbon/wallet?demo=1").json()
    assert w["available"] == pytest.approx(w["total_credits"] * 0.7)

    def sale(value, action):
        return client.post(
            "/api/carbon/sale?demo=1",
            json={"credits": value, "action": action, "buyer": "School"},
        )

    assert sale(-1, "SELL").status_code == 422
    assert sale(w["available"] * 2, "RETIRE").status_code == 409
    assert sale(w["available"] / 2, "SELL").json()["status"] == "SOLD"
    assert sale(w["available"] / 2, "RETIRE").json()["status"] == "RETIRED"
    assert client.get("/api/ledger/verify?demo=1").json()["valid"]
    with session(True) as (db, _):
        db.execute(
            "UPDATE carbon_credits_ledger SET credits_amount=20 WHERE tx_type='SELL'"
        )
    assert not client.get("/api/ledger/verify?demo=1").json()["valid"]


def test_baseline_run_and_missing_measurements(client, monkeypatch):
    t = int(time.time()) - 12
    boundaries = iter([t, t + 6])
    monkeypatch.setattr(
        "backend.triarch_hub.routes.trial_time", lambda _: next(boundaries)
    )
    assert client.post("/api/runs/start", json={"mode": "baseline"}).status_code == 200
    send(client, N2, 1, t)
    send(client, N2, 2, t + 5)
    assert client.post("/api/runs/stop").json()["mean_w"] == pytest.approx(2.4)
    assert client.get("/api/carbon/wallet").json()["available"] == 0
    send(client, N2, 3, t + 10, current_a=0.1)
    assert client.get("/api/carbon/summary").json()["kwh_saved"] == 0
    send(client, N2, 4, t + 15, current_a=0.1)
    assert client.get("/api/carbon/summary").json()["kwh_saved"] == pytest.approx(
        1.2 * 5 / 3600000
    )
    send(client, N2, 5, t + 16, current_a=None)
    assert client.get("/api/carbon/summary").json()["power_w"] is None


def test_offline_demo_replays_real_batch_path(client):
    assert client.post("/api/demo/reconnect").json() == {"accepted": 8, "rejected": 1}
    o = client.get("/api/overview?demo=1").json()
    assert o["ledger"]["valid"]
    assert any(
        e["kind"] == "batch_sync" and json.loads(e["detail"])["accepted"] == 8
        for e in o["events"]
    )
    assert client.get("/api/ledger/verify").json()["count"] == 0


def test_capsule_audit_and_tail_loss(client):
    from backend.merge_engine.capsule_security import sign_capsule
    from backend.merge_engine.models import CaseCapsule

    cap = sign_capsule(CaseCapsule(patient_id="test-case").model_dump())
    assert (
        client.post("/api/capsule", json=cap).json()["verification_status"]
        == "VERIFIED"
    )
    cap["patient_name"] = "Changed"
    assert (
        client.post("/api/capsule", json=cap).json()["verification_status"]
        == "TAMPERED"
    )
    check = client.get("/api/ledger/verify").json()
    assert (check["verified"], check["rejected"]) == (1, 1)
    with session() as (db, _):
        db.execute("DELETE FROM readings WHERE id=2")
    assert client.get("/api/ledger/verify").json()["tampered_record_id"] == 2


def test_incident_report_survives_resolution_and_restart(client):
    assert client.get("/api/response/incidents?demo=1").json() == []
    room = client.post(
        "/api/breathenet/simulate-hazard", json={"scenario": "SMOKE"}
    ).json()
    incident_id = room["incident"]["capsule"]["patient_id"]
    report_url = f"/api/response/incidents/{incident_id}/report?demo=1"
    opened = client.get(report_url).json()
    assert opened["incident"]["status"] == "open"
    assert opened["incident"]["category"] == "smoke"
    assert opened["incident"]["closed_at"] is None
    assert [event["kind"] for event in opened["timeline"]] == ["opened"]

    # Raising SOS again adds a flag to the same capsule. The opening stays smoke.
    duplicate = client.post("/api/breathenet/sos?demo=1").json()
    assert duplicate["capsule"]["patient_id"] == incident_id
    resident = client.post("/api/breathenet/rfid-scan?demo=1", json={"uid": "A001"})
    assert resident.status_code == 200
    unit = client.get("/api/overview?demo=1").json()["dispatch"]["active_offers"][0]
    assignment = {"ambulance_id": unit["ambulance_id"]}
    assert (
        client.post("/api/response/assign?demo=1", json=assignment).status_code == 200
    )
    assert (
        client.post("/api/response/assign?demo=1", json=assignment).status_code == 409
    )

    warden = {"uid": "B002"}
    scan_url = "/api/breathenet/rfid-scan?demo=1"
    assert client.post(scan_url, json=warden).status_code == 200
    assert client.get(report_url).json()["incident"]["status"] == "acknowledged"
    assert client.post(scan_url, json=warden).status_code == 409
    assert (
        client.post(
            "/api/breathenet/simulate-hazard", json={"scenario": "NORMAL"}
        ).status_code
        == 200
    )
    assert client.post(scan_url, json={**warden, "reset": True}).status_code == 200
    assert client.post(scan_url, json={**warden, "reset": True}).status_code == 409
    assert client.get("/api/overview?demo=1").json()["room"]["incident"] is None

    with TestClient(app) as restarted:
        exported = restarted.get(report_url)
        assert exported.status_code == 200
        assert exported.headers["content-disposition"] == (
            f'attachment; filename="triarch-incident-{incident_id}.json"'
        )
        report = exported.json()
        assert set(report) == {"schema_version", "incident", "timeline", "integrity"}
        assert report["schema_version"] == 1
        assert report["incident"] == {
            "id": incident_id,
            "status": "resolved",
            "opened_at": opened["incident"]["opened_at"],
            "closed_at": report["timeline"][-1]["timestamp"],
            "category": "smoke",
        }
        assert re.fullmatch(r"SOS-[0-9a-f]{10}", incident_id)
        assert [(event["kind"], event["label"]) for event in report["timeline"]] == [
            ("opened", "Smoke SOS opened"),
            ("unit_assigned", "Demo ambulance assigned"),
            ("acknowledged", "Staff acknowledged"),
            ("resolved", "Alarm cleared"),
        ]
        for event in report["timeline"]:
            assert set(event) == {"timestamp", "kind", "label"}
            assert re.fullmatch(
                r"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z", event["timestamp"]
            )
        times = [event["timestamp"] for event in report["timeline"]]
        assert times == sorted(times)
        assert report["integrity"] == {
            "capsule_signature_valid": True,
            "ledger_status": "verified",
            "ledger_head_hash": restarted.get("/api/ledger/verify?demo=1").json()[
                "head"
            ],
        }
        summaries = restarted.get("/api/response/incidents?demo=1").json()
        assert summaries == [report["incident"]]
        new_id = restarted.post("/api/breathenet/sos?demo=1").json()["capsule"][
            "patient_id"
        ]
        summaries = restarted.get("/api/response/incidents?demo=1").json()
        assert [item["id"] for item in summaries] == [new_id, incident_id]
        assert summaries[0]["category"] == "manual"
        assert "A001" not in exported.text and "B002" not in exported.text


def test_incident_report_isolates_modes_and_requires_existing_id(client):
    live = client.post("/api/breathenet/sos").json()["capsule"]["patient_id"]
    demo = client.post("/api/breathenet/sos?demo=1").json()["capsule"]["patient_id"]
    assert [i["id"] for i in client.get("/api/response/incidents").json()] == [live]
    for incident_id, query in [
        (demo, ""),
        (live, "?demo=1"),
        ("SOS-0123456789", "?demo=1"),
        ("unknown", "?demo=1"),
    ]:
        assert (
            client.get(
                f"/api/response/incidents/{incident_id}/report{query}"
            ).status_code
            == 404
        )


def test_incident_report_integrity_matches_current_checks(client, monkeypatch):
    incident_id = client.post("/api/breathenet/sos?demo=1").json()["capsule"][
        "patient_id"
    ]
    report_url = f"/api/response/incidents/{incident_id}/report?demo=1"
    original = client.get(report_url).json()["integrity"]
    assert (
        original["capsule_signature_valid"] and original["ledger_status"] == "verified"
    )
    assert client.post("/api/ledger/tamper_demo?demo=1").status_code == 200
    flagged = client.get(report_url).json()["integrity"]
    assert flagged == {**original, "ledger_status": "mismatch"}
    client.post("/api/ledger/tamper_demo?demo=1")
    assert client.get(report_url).json()["integrity"] == original

    with session(True) as (db, _):
        record = db.execute(
            "SELECT payload_json FROM readings WHERE kind='sos'"
        ).fetchone()
        payload = json.loads(record["payload_json"])
        payload["patient_name"] = "Altered capsule"
        db.execute(
            "UPDATE readings SET payload_json=? WHERE kind='sos'",
            (json.dumps(payload),),
        )
    assert client.get(report_url).json()["integrity"] == {
        **original,
        "capsule_signature_valid": False,
        "ledger_status": "mismatch",
    }

    def verify_unavailable(db, state):
        raise OperationalError("ledger check failed")

    monkeypatch.setattr(incident_archive, "verify", verify_unavailable)
    assert client.get(report_url).json()["integrity"] == {
        "capsule_signature_valid": False,
        "ledger_status": "unavailable",
        "ledger_head_hash": None,
    }


def test_incident_archive_upgrades_an_open_demo_with_partial_history(client):
    cap = client.post("/api/breathenet/sos?demo=1").json()["capsule"]
    assert (
        client.post(
            "/api/breathenet/rfid-scan?demo=1", json={"uid": "B002"}
        ).status_code
        == 200
    )
    with session(True) as (db, _):
        db.execute("DROP TABLE response_incidents")
        db.execute("PRAGMA user_version=1")

    report_url = f"/api/response/incidents/{cap['patient_id']}/report?demo=1"
    with TestClient(app) as restarted:
        report = restarted.get(report_url).json()
        assert report["incident"]["status"] == "acknowledged"
        assert report["incident"]["closed_at"] is None
        assert report["integrity"]["capsule_signature_valid"]
        assert [event["kind"] for event in report["timeline"]] == [
            "opened",
            "acknowledged",
        ]
        reset = restarted.post(
            "/api/breathenet/rfid-scan?demo=1", json={"uid": "B002", "reset": True}
        )
        assert reset.status_code == 200
        assert restarted.get(report_url).json()["incident"]["status"] == "resolved"


def test_station_missing_is_not_zero_and_no_resource_fixtures(client):
    view = client.get("/api/station").json()
    assert view["source"] == "hardware" and view["score"] is None
    assert view["energy"]["wh"] is None and view["energy"]["power_w"] is None
    assert not {"dispatch", "capacity", "blood", "wallet", "queue"} & view.keys()
    now = time.time()
    send(client, N1, 1, now)
    send(
        client,
        N2,
        1,
        now,
        mq3=None,
        motion=False,
        obstacle=True,
        distance_cm=26,
        soil_pct=0,
        water_detected=False,
        mq7_raw=187,
        meter_ok=False,
    )
    view = client.get("/api/station").json()
    b = view["nodes"][N2]["values"]
    assert view["score"] == 100 and view["controls"]["hold"]
    assert b["soil_pct"] == 0 and b["motion"] is False and b["mq7_raw"] == 187
    assert "gps" not in b and view["energy"]["power_w"] is None
    assert "mq3" not in client.post("/api/breathenet/calibrate").json()
    with session() as (_, state):
        state["nodes"][N2]["ts"] -= 60
    view = client.get("/api/station").json()
    assert view["score"] is None and view["nodes"][N2]["status"] == "stale"
    assert view["nodes"][N2]["values"] == {}


def test_station_manual_incident_has_separate_steps_and_private_archive(client):
    client.post("/api/breathenet/sos")
    id = client.get("/api/station").json()["active_id"]
    path = "/api/response/incidents/" + id
    assert client.post(path + "/resolve", json={"checked": True}).status_code == 409
    assert client.post(path + "/acknowledge?demo=1").status_code == 409
    assert client.post(path + "/acknowledge").status_code == 200
    assert client.post(path + "/acknowledge").status_code == 409
    assert client.post(path + "/resolve", json={"checked": False}).status_code == 422
    assert client.post(path + "/resolve", json={"checked": True}).status_code == 200
    assert client.post(path + "/resolve", json={"checked": True}).status_code == 409
    with TestClient(app) as restarted:
        report = restarted.get(path + "/report").json()
        assert [i["kind"] for i in report["timeline"]] == [
            "opened",
            "acknowledged",
            "resolved",
        ]
        assert report["integrity"]["capsule_signature_valid"]
        assert "patient" not in json.dumps(report) and "uid" not in json.dumps(report)
        assert restarted.get("/api/station").json()["active_id"] is None


def test_station_compares_only_measured_dc_intervals_including_increases(
    client, monkeypatch
):
    t = time.time() - 16
    boundaries = iter([t, t + 6, t + 10, t + 16])
    monkeypatch.setattr(
        "backend.triarch_hub.routes.trial_time", lambda _: next(boundaries)
    )
    for i, mode in enumerate(["baseline", "optimized"]):
        assert client.post("/api/runs/start", json={"mode": mode}).is_success
        for j in range(2):
            send(
                client, N2, 2 * i + j + 1, t + 10 * i + 5 * j, current_a=0.04 * (i + 1)
            )
        assert client.post("/api/runs/stop").is_success
    e = client.get("/api/station").json()["energy"]
    assert e["seconds"] == 10 and e["wh"] == pytest.approx((0.48 + 0.96) * 5 / 3600)
    assert e["comparison"] == {
        "status": "available",
        "baseline_id": 1,
        "optimized_id": 2,
    }
    assert e["runs"][0]["coverage_fraction"] == pytest.approx(5 / 6)
    assert e["comparison_wh"] == pytest.approx(-0.48 * 5 / 3600)
    send(client, N2, 5, t + 20, voltage_v=None)
    assert client.get("/api/station").json()["energy"]["power_w"] is None


def test_station_incomplete_input_does_not_imply_normal_or_excess(client):
    now = time.time()
    send(client, N1, 1, now, mq135=900, mq135_base=None, flame=None)
    send(client, N2, 1, now, mq3=None, sound_rms_base=None, meter_ok=False)
    v = client.get("/api/station").json()
    assert v["score"] is None and v["hazard"] == "PARTIAL"
    assert v["energy"]["power_w"] is None


def test_first_reference_requires_complete_pair_and_controls_stay_held(client):
    now = time.time()
    send(client, N1, 1, now, mq135_base=None)
    assert client.post("/api/breathenet/calibrate").status_code == 409
    send(client, N2, 1, now, mq3=None, sound_rms_base=None)
    assert client.get("/api/station").json()["score"] is None
    assert client.post("/api/breathenet/calibrate").json() == {
        "mq135": 200,
        "sound_rms": 0,
    }
    send(client, N1, 2, now + 1, mq135_base=None)
    assert client.get("/api/station").json()["score"] == 100
    assert (
        client.post("/api/breathenet/control", json={"auto_mode": True}).status_code
        == 409
    )


def test_period_coverage_gaps_zero_and_delayed_samples(client, monkeypatch):
    t = time.time() - 100
    boundaries = iter([t, t + 40, t + 50, t + 80, t + 90, t + 90])
    monkeypatch.setattr(
        "backend.triarch_hub.routes.trial_time", lambda _: next(boundaries)
    )

    def trial(mode):
        assert client.post("/api/runs/start", json={"mode": mode}).is_success

    def energy():
        return client.get("/api/station").json()["energy"]

    trial("baseline")
    assert energy()["comparison"]["status"] == "in_progress"
    for seq, offset in enumerate([-10, -5, 0, 15, 30], 1):
        send(client, N2, seq, t + offset, current_a=1, voltage_v=2)
    client.post("/api/runs/stop")
    trial("optimized")
    send(client, N2, 6, t + 50, current_a=1, voltage_v=1)
    send(client, N2, 7, t + 65, current_a=1, voltage_v=1)
    send(client, N2, 8, t + 66, meter_ok=False)
    send(client, N2, 9, t + 70, current_a=0)
    client.post("/api/runs/stop")
    result = energy()
    assert result["seconds"] == 55
    assert result["power_w"] is None
    assert [r["coverage_fraction"] for r in result["runs"]] == [0.5, 0.75]
    assert result["comparison_wh"] == pytest.approx(15 / 3600)
    trial("baseline")
    client.post("/api/runs/stop")
    assert energy()["comparison_wh"] is None
    assert energy()["comparison"]["status"] == "no_pair"
    assert client.get("/api/station?demo=1").json()["energy"]["runs"] == []


def test_drill_zero_duration_has_no_comparison(client):
    client.post("/api/demo/tick")
    for mode in ("baseline", "optimized"):
        client.post("/api/runs/start?demo=1", json={"mode": mode})
        client.post("/api/runs/stop?demo=1")
    energy = client.get("/api/station?demo=1").json()["energy"]
    assert energy["comparison"]["status"] == "insufficient_data"
    assert energy["comparison_wh"] is None
