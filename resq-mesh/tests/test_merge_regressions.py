"""Regressions found while combining the MQTT lab with the hardware project."""
import importlib.util
from pathlib import Path
import time

import pytest

from resq import config, contract
from resq.gateway import app as gateway
from resq.live import EventStore
from resq.security import sign_sos, verify_sos
from resq.city.planner import template_plan
from resq.city.triage import triage
from resq.city.app import REGISTRY_SEED
from resq.sim import Building


def packet(**changes):
    p = dict(sos_id="b1-101", bid="b1", lat=12.923, lon=77.515, hazard="fire",
             severity=3, score=0, inside=4, ts=1764950400, seq=101)
    p.update(changes)
    p["hmac"] = sign_sos(p, b"test-key")
    return p


@pytest.mark.parametrize("changes", [
    {"lat": float("nan")}, {"lon": float("inf")}, {"lat": 91}, {"lon": -181},
    {"severity": 2.5}, {"inside": -1}, {"score": 101}, {"score": True},
    {"seq": -1}, {"seq": 2**32}, {"seq": 101.5}, {"ts": -1},
    {"bid": "b1|extra"}, {"sos_id": "different"}, {"hazard": "unknown"},
])
def test_signed_but_invalid_fields_are_rejected(changes):
    assert not verify_sos(packet(**changes), b"test-key")


def test_non_ascii_signature_is_rejected_without_exception():
    assert not verify_sos({**packet(), "hmac": "é" * 64}, b"test-key")


def test_unknown_occupancy_and_stale_frdm():
    state = gateway.State()
    assert state.snapshot()["people"]["inside"] is None
    state.nodes["frdm"] = {"status": "online", "last_seen": time.time() - 20}
    assert state.snapshot()["nodes"]["frdm"]["status"] == "stale"


def test_malformed_telemetry_cannot_break_snapshot(monkeypatch):
    monkeypatch.setattr(gateway, "state", gateway.State())
    for data in ({}, {"score": "bad"}, "not-json"):
        gateway.on_message(contract.t_env(config.BUILDING_ID), data)
        assert gateway.state.snapshot()["env"] is None
    valid = dict(mq135=1.0, mq3=1.0, temp=27, hum=50, sound=0, lux=0,
                 flame=False, score=100, level=0, relay_on=False, ts=1)
    assert contract.valid_environment(valid)
    assert not contract.valid_environment({**valid, "temp": float("nan")})
    gateway.on_message(contract.t_env(config.BUILDING_ID), valid)
    assert gateway.state.snapshot()["env"]["sound"] == 0


def test_raw_rfid_never_reaches_event_store(tmp_path, monkeypatch):
    store = EventStore(str(tmp_path / "events.db"))
    monkeypatch.setattr(gateway, "store", store)
    monkeypatch.setattr(gateway, "state", gateway.State())
    gateway.on_message(contract.t_people(config.BUILDING_ID),
                       {"inside": 1, "event": "in", "tag_hash": "keyed", "ts": 1,
                        "uid": "RAW_UID", "name": "PRIVATE_NAME"})
    saved = store.recent()[0]["payload"]
    assert set(saved) == {"inside", "event", "tag_hash", "ts"}
    assert "RAW_UID" not in str(store.recent())
    store.db.close()


def test_brief_does_not_claim_unobserved_actuator_changes():
    p = packet()
    text = template_plan({**p, "triage": triage(p, REGISTRY_SEED)})
    assert "Simulated" in text and "No real dispatch" in text
    assert "already cut" not in text
    assert "not been independently verified" in text


def test_offline_tiles_require_permitted_source():
    path = Path(__file__).resolve().parents[1] / "tools" / "download_tiles.py"
    spec = importlib.util.spec_from_file_location("tile_helper", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    for url, permitted in [
        ("https://tile.openstreetmap.org/{z}/{x}/{y}.png", True),
        ("https://a.tile.openstreetmap.org/{z}/{x}/{y}.png", True),
        ("https://tiles.example/{z}/{x}/{y}.png", False),
    ]:
        with pytest.raises(ValueError):
            module.validate_source(url, permitted)
    module.validate_source("https://tiles.example/{z}/{x}/{y}.png", True)


def test_simulator_values_are_repeatable_for_a_given_scenario_time(monkeypatch):
    monkeypatch.setattr("resq.sim.time.time", lambda: 100.0)
    building = Building("fixture")
    assert building.readings() == building.readings()
    assert building.readings()["amps"] == 0.6
    building.mode = "fire"
    building.mode_since = 95.0
    first = building.readings()
    assert first == building.readings()
    assert first["flame"] is True and first["temp"] == 47
