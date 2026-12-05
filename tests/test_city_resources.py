"""City Command resource directory: provenance, validation and simulation-only workflows."""

import pytest
from fastapi.testclient import TestClient

from backend.merge_engine.service import app, dispatch_coordinator
from backend.triarch_hub import incidents, resources


@pytest.fixture
def client(tmp_path, monkeypatch):
    monkeypatch.setenv("TRIARCH_DB", str(tmp_path / "test.db"))
    monkeypatch.setenv("OLLAMA_HOST", "http://127.0.0.1:1")
    monkeypatch.delenv("TRIARCH_LEGACY_DEMO", raising=False)
    dispatch_coordinator.reset_demo()
    incidents.drill_dispatch.reset_demo()
    with TestClient(app) as c:
        yield c
    dispatch_coordinator.reset_demo()
    incidents.drill_dispatch.reset_demo()


def test_live_directory_never_reports_availability(client):
    d = client.get("/api/resources").json()
    assert d["mode"] == "live" and d["anchor"]["kind"] == "building" and d["incident"] is None
    assert {len(d[k]) > 0 for k in ("hospitals", "pharmacies", "blood_banks", "ambulances")} == {True}
    for h in d["hospitals"]:
        assert h["capacity"] == {"total_beds": None, "icu_available": None, "source": "none"}
    for p in d["pharmacies"]:
        assert p["stock"] == [] and p["stock_status"] == "unknown" and p["stock_source"] == "none"
    for b in d["blood_banks"]:
        assert b["inventory_by_group"] is None and b["inventory_source"] == "none"
    assert all(a["source"] == "demo_fleet" for a in d["ambulances"])
    assert d["blood_requests"] == []


def test_resources_sorted_by_distance_with_nearest_emergency(client):
    d = client.get("/api/resources?demo=1").json()
    for key in ("hospitals", "pharmacies", "blood_banks", "ambulances"):
        dist = [x["distance_km"] for x in d[key]]
        assert dist == sorted(dist)
    flagged = [h for h in d["hospitals"] if h["nearest_emergency"]]
    assert len(flagged) == 1 and flagged[0]["emergency"]
    assert flagged[0]["id"] == next(h for h in d["hospitals"] if h["emergency"])["id"]


def test_demo_stock_is_labelled_and_categorised(client):
    d = client.get("/api/resources?demo=1").json()
    stocked = [p for p in d["pharmacies"] if p["stock"]]
    assert stocked and all(p["stock_source"] == "demo" for p in stocked)
    assert all(i["source"] == "demo" for p in stocked for i in p["stock"])
    assert set(d["categories"]) == {"general", "emergency", "oxygen", "first_aid", "burn_care"}
    for p in d["pharmacies"]:
        assert "general" in p["categories"]
        assert set(p["categories"]) <= set(d["categories"])
    # Demo stock is seeded once, into the drill database only.
    again = client.get("/api/resources?demo=1").json()
    assert sum(len(p["stock"]) for p in again["pharmacies"]) == sum(len(p["stock"]) for p in d["pharmacies"])


def test_reported_stock_flows_into_live_directory(client):
    body = {"items": [{"item": "Burn dressing", "category": "burn_care", "quantity": 3, "unit": "packs"}]}
    r = client.post("/api/resources/pharmacies/SHOP-SANJIVANI-5TH/stock", json=body)
    assert r.status_code == 200 and r.json()["items"] == 1
    p = next(x for x in client.get("/api/resources").json()["pharmacies"] if x["id"] == "SHOP-SANJIVANI-5TH")
    assert p["stock_source"] == "reported" and p["stock_status"] == "limited"
    assert p["stock"][0]["quantity"] == 3 and p["stock_updated_at"] is not None
    assert client.get("/api/ledger/verify").json()["valid"]


@pytest.mark.parametrize(
    "path,body",
    [
        ("/api/resources/pharmacies/NOPE/stock", {"items": [{"item": "x", "category": "general", "quantity": 1, "unit": "u"}]}),
        ("/api/resources/pharmacies/SHOP-MEDPLUS-80FT/stock", {"items": []}),
        ("/api/resources/pharmacies/SHOP-MEDPLUS-80FT/stock", {"items": [{"item": "x", "category": "food", "quantity": 1, "unit": "u"}]}),
        ("/api/resources/pharmacies/SHOP-MEDPLUS-80FT/stock", {"items": [{"item": "x", "category": "general", "quantity": -1, "unit": "u"}]}),
        ("/api/resources/blood/request?demo=1", {"bank_id": "BB-RC-02", "blood_group": "Z+", "units": 1}),
        ("/api/resources/blood/request?demo=1", {"bank_id": "BB-RC-02", "blood_group": "O-", "units": 9}),
        ("/api/resources/blood/request?demo=1", {"bank_id": "NOPE", "blood_group": "O-", "units": 1}),
    ],
)
def test_invalid_input_is_rejected(client, path, body):
    assert client.post(path, json=body).status_code in (404, 422)


def test_blood_request_is_simulation_only_and_hash_chained(client):
    live = client.post("/api/resources/blood/request", json={"bank_id": "BB-RC-02", "blood_group": "O-", "units": 2})
    assert live.status_code == 409
    r = client.post("/api/resources/blood/request?demo=1", json={"bank_id": "BB-RC-02", "blood_group": "O-", "units": 2})
    assert r.status_code == 200
    out = r.json()
    assert out["simulation"] is True and out["status"] == "SUBMITTED" and len(out["record_hash"]) == 64
    reqs = client.get("/api/resources?demo=1").json()["blood_requests"]
    assert reqs[0]["request_id"] == out["request_id"] and reqs[0]["patient_blood_group"] == "O-"
    assert client.get("/api/ledger/verify?demo=1").json()["valid"]


def test_offers_only_for_open_triarch_incident(client):
    before = client.get("/api/resources?demo=1").json()
    assert all(a["offer"] is None and a["status"] != "OFFERED" for a in before["ambulances"])
    assert client.post("/api/breathenet/sos?demo=1", json={}).status_code == 200
    d = client.get("/api/resources?demo=1").json()
    assert d["anchor"]["kind"] == "incident" and d["incident"]["flags"]
    offered = [a for a in d["ambulances"] if a["offer"]]
    assert offered
    r = client.post("/api/response/assign?demo=1", json={"ambulance_id": offered[0]["id"]})
    assert r.status_code == 200
    after = client.get("/api/resources?demo=1").json()
    assert [a["id"] for a in after["ambulances"] if a["assigned"]] == [offered[0]["id"]]


def test_history_returns_recorded_samples_only(client):
    assert client.get("/api/breathenet/history").json() == {"source": "hardware", "points": []}
    client.post("/api/demo/tick?demo=1", json={})
    h = client.get("/api/breathenet/history?demo=1&limit=10").json()
    assert h["source"] == "simulated" and 0 < len(h["points"]) <= 10
    ts = [p["ts"] for p in h["points"]]
    assert ts == sorted(ts) and len(set(ts)) == len(ts)
    for p in h["points"]:
        assert {"temp_c", "rh_pct", "mq135", "sound_rms", "power_w", "score"} <= set(p)


def test_category_mapping_comes_from_listing():
    assert resources.listed_categories(["Burn dressings", "First aid"]) == ["general", "first_aid", "burn_care"]
    assert resources.listed_categories(["Medical oxygen"]) == ["general", "oxygen"]
    assert resources.RBC_COMPATIBLE["O-"] == ["O-"] and len(resources.RBC_COMPATIBLE["AB+"]) == 8
