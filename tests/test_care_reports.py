"""Patients, triage queue, golden-hour handoff, AI reports and the blood network."""

import pytest
from fastapi.testclient import TestClient

from backend.merge_engine.service import app, dispatch_coordinator
from backend.triarch_hub import care, incidents


@pytest.fixture
def client(tmp_path, monkeypatch):
    monkeypatch.setenv("TRIARCH_DB", str(tmp_path / "test.db"))
    monkeypatch.setenv("OLLAMA_HOST", "http://127.0.0.1:1")
    monkeypatch.setenv("TRIARCH_REPORT_AI_TIMEOUT", "0.5")
    monkeypatch.delenv("TRIARCH_LEGACY_DEMO", raising=False)
    dispatch_coordinator.reset_demo()
    incidents.drill_dispatch.reset_demo()
    with TestClient(app) as c:
        yield c


def test_triage_rule_matches_legacy_metrics_and_explains_itself():
    t = care.triage({"heart_rate": 138, "spo2": 93, "systolic_bp": 86, "respiratory_rate": 26}, ["hemorrhage"], 0.5)
    assert t["band"] == "RED" and t["severity"] == 10.0
    assert round(1 + sum(r["points"] for r in t["reasons"]), 2) == 1 + 2.5 + 1.0 + 1.5 + 1.2 + 3.0
    calm = care.triage({"heart_rate": 80, "spo2": 98}, [], 0.5)
    assert calm["band"] == "GREEN" and calm["reasons"] == []


def test_unmeasured_vitals_are_never_defaulted():
    t = care.triage({}, [], 0.5)
    assert t["band"] == "UNASSESSED" and t["priority"] is None
    only_spo2 = care.triage({"spo2": 84}, [], 0.5)
    assert [r["text"] for r in only_spo2["reasons"]] == ["SpO₂ 84% (<85)"]  # no phantom 80 bpm / 120 mmHg


def test_live_queue_is_empty_and_never_seeded(client):
    q = client.get("/api/care/queue").json()
    assert q["items"] == [] and q["source"] == "hardware"
    client.post("/api/demo/tick?demo=1", json={})
    assert client.get("/api/care/queue").json()["items"] == []


def test_drill_queue_is_ranked_with_reasons(client):
    client.post("/api/demo/tick?demo=1", json={})
    items = client.get("/api/care/queue?demo=1").json()["items"]
    assert len(items) == len(care.DRILL) and all(i["source"] == "drill" for i in items)
    bands = [i["triage"]["band"] for i in items]
    assert bands == sorted(bands, key=["RED", "UNASSESSED", "YELLOW", "GREEN"].index)
    assert all(i["triage"]["reasons"] for i in items if i["triage"]["band"] == "RED")
    client.post("/api/demo/tick?demo=1", json={})
    assert len(client.get("/api/care/queue?demo=1").json()["items"]) == len(care.DRILL)  # seeded once


def test_sos_casualty_register_vitals_handoff_received(client):
    assert client.post("/api/breathenet/sos", json={}).status_code == 200
    q = client.get("/api/care/queue").json()
    virtual = [i for i in q["items"] if i.get("virtual")]
    assert len(virtual) == 1 and virtual[0]["triage"]["band"] == "UNASSESSED"
    r = client.post("/api/care/casualties", json={"label": "Room A occupant", "incident_id": virtual[0]["incident_id"]})
    assert r.status_code == 201 and r.json()["source"] == "sos"
    cid = r.json()["id"]
    assert not [i for i in client.get("/api/care/queue").json()["items"] if i.get("virtual")]
    assert client.post(f"/api/care/casualties/{cid}/vitals", json={}).status_code == 422
    assert client.post(f"/api/care/casualties/{cid}/vitals", json={"spo2": 140}).status_code == 422
    v = client.post(f"/api/care/casualties/{cid}/vitals", json={"spo2": 88, "heart_rate": 120}).json()
    assert v["vitals"] == {"spo2": 88, "heart_rate": 120} and v["vitals_by"].startswith("staff")
    hospital = client.get("/api/care/queue").json()["hospitals"][0]["id"]
    assert client.post(f"/api/care/casualties/{cid}/handoff", json={"hospital_id": "NOPE"}).status_code == 404
    h = client.post(f"/api/care/casualties/{cid}/handoff", json={"hospital_id": hospital}).json()
    assert h["packet"]["triage"]["band"] in ("RED", "YELLOW") and len(h["record_hash"]) == 64
    assert "Not transmitted" in h["packet"]["notice"]
    rec = client.post(f"/api/care/handoffs/{h['id']}/received").json()
    assert rec["received_at"] is not None
    pkt = client.get(f"/api/care/handoffs/{h['id']}").json()
    assert pkt["received_at"] == rec["received_at"] and pkt["casualty"]["id"] == cid
    assert client.get("/api/ledger/verify").json()["valid"]


def test_reports_are_deterministic_without_ai_and_downloadable(client):
    client.post("/api/demo/tick?demo=1", json={})
    r = client.post("/api/reports?demo=1", json={"kind": "shift"})
    assert r.status_code == 201
    rep = r.json()
    assert rep["narrative"] is None and rep["narrative_source"].startswith("deterministic")
    assert rep["headline"]["casualties"] == len(care.DRILL) and rep["facts"]["mode"] == "simulation"
    md = client.get(f"/api/reports/{rep['id']}?demo=1&format=md")
    assert md.status_code == 200 and "No AI narrative" in md.text and rep["id"] in md.text
    assert client.post("/api/reports?demo=1", json={"kind": "incident"}).status_code == 422
    assert client.post("/api/reports?demo=1", json={"kind": "incident", "incident_id": "SOS-0000000000"}).status_code == 404
    assert [x["id"] for x in client.get("/api/reports?demo=1").json()] == [rep["id"]]


def test_reports_use_local_ai_text_when_available(client, monkeypatch):
    from backend.triarch_hub import reports

    async def fake(facts, offline):
        return "Two drill casualties need immediate attention.", "ollama:test-model"

    monkeypatch.setattr(reports, "narrative", fake)
    rep = client.post("/api/reports?demo=1", json={"kind": "shift"}).json()
    assert rep["narrative_source"] == "ollama:test-model" and rep["narrative"].startswith("Two drill")
    assert "Check it against them" in client.get(f"/api/reports/{rep['id']}?demo=1&format=md").text


def test_blood_network_simulation_only_and_kpis_match_units(client):
    live = client.get("/api/blood/network").json()
    assert live["source"] == "none" and live["units"] == [] and live["facilities"]
    d = client.get("/api/blood/network?demo=1").json()
    assert d["kpis"]["units_listed"] == len(d["units"])
    assert d["kpis"]["available"] == sum(u["status"] == "AVAILABLE_RELEASED" for u in d["units"])
    days = [u["days_until_expiry"] for u in d["units"] if u["status"] == "AVAILABLE_RELEASED"]
    assert days == sorted(days)  # first-expired, first-out
    rid = next(r["request_id"] for r in d["requests"] if r["status"] == "SUBMITTED")
    assert client.post("/api/blood/action", json={"action": "ACCEPT_REQUEST", "request_id": rid}).status_code == 409
    assert client.post("/api/blood/action?demo=1", json={"action": "ACCEPT_REQUEST", "request_id": "NOPE"}).status_code == 404
    ok = client.post("/api/blood/action?demo=1", json={"action": "ACCEPT_REQUEST", "request_id": rid})
    assert ok.status_code == 200 and ok.json()["simulation"]
    d2 = client.get("/api/blood/network?demo=1").json()
    uid = next(u["unit_id"] for u in d2["units"] if u["status"] == "AVAILABLE_RELEASED" and u["blood_group_display"] != "O-")
    assert client.post("/api/blood/action?demo=1", json={"action": "QUARANTINE_UNIT", "unit_id": "NOPE"}).status_code == 404
    q = client.post("/api/blood/action?demo=1", json={"action": "QUARANTINE_UNIT", "unit_id": uid, "reason": "Cold-chain excursion check"})
    assert q.status_code == 200 and q.json()["simulation"]
    d3 = client.get("/api/blood/network?demo=1").json()
    assert next(u for u in d3["units"] if u["unit_id"] == uid)["status"] == "QUARANTINED"


def test_link_history_and_sent_fields_only(client):
    client.post("/api/demo/tick?demo=1", json={})
    h = client.get("/api/connectivity/history?demo=1&points=6&step_s=10").json()
    assert len(h["series"]["node_breathe_1"]) == 6
    assert client.get("/api/connectivity/history").json()["series"]["node_breathe_1"][0]["pdr"] is None
