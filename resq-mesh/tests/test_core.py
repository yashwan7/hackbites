import json
import os


from resq.city.planner import template_plan, ollama_plan
from resq.city.triage import choose_blood_bank, choose_hospital, choose_responders, haversine_km, triage
from resq.score import band, escalation_level, health_score
from resq.security import ReplayGuard, hash_tag, sign_sos, sos_signing_string, verify_sos

KEY = b"test-key"
REG = json.load(open(os.path.join(os.path.dirname(__file__), "..", "resq", "city", "data", "registry.json")))


def sos(**kw):
    p = {"sos_id": "b1-101", "bid": "b1", "lat": 12.923, "lon": 77.515, "hazard": "fire", "severity": 3,
         "score": 0, "inside": 4, "ts": 1764950400, "seq": 101}
    p.update(kw)
    p["hmac"] = sign_sos(p, KEY)
    return p


# ---------- security ----------
def test_signing_string_is_fixed_format():
    assert sos_signing_string(sos()) == "b1-101|b1|12.92300|77.51500|fire|3|0|4|1764950400|101"


def test_known_hmac_vector():
    # Firmware must reproduce this exact value (see CONTRACT.md test vector).
    assert sign_sos(sos(), KEY) == "fe436aa69aec34eb065568c73596cf86853f5361e0377c1c6938da672a315a1f"


def test_verify_accepts_valid_and_rejects_tampering():
    p = sos()
    assert verify_sos(p, KEY)
    assert not verify_sos({**p, "severity": 1}, KEY)
    assert not verify_sos({**p, "hmac": "0" * 64}, KEY)
    assert not verify_sos(p, b"other-key")
    assert not verify_sos({k: v for k, v in p.items() if k != "lat"}, KEY)


def test_verify_uppercase_hex_ok():
    p = sos()
    assert verify_sos({**p, "hmac": p["hmac"].upper()}, KEY)


def test_replay_guard():
    clock = [1000.0]
    g = ReplayGuard(window=30, clock=lambda: clock[0])
    assert g.check("b1", 10, "b1-10") == "new"
    clock[0] += 5
    assert g.check("b1", 10, "b1-10") == "retry"      # node retry every 5 s
    clock[0] += 5
    assert g.check("b1", 10, "b1-10") == "retry"
    assert g.check("b1", 10, "b1-x") == "replay"      # reused seq, different id
    assert g.check("b1", 9, "b1-9") == "replay"       # older seq
    assert g.check("b1", 11, "b1-11") == "new"
    clock[0] += 31
    assert g.check("b1", 11, "b1-11") == "replay"     # captured copy after a quiet gap
    assert g.check("b2", 1, "b2-1") == "new"


def test_tag_hash_hides_uid():
    h = hash_tag("04a1b2c301", KEY)
    assert h == hash_tag("04A1B2C301", KEY) and len(h) == 16 and "04A1" not in h


# ---------- score ----------
def test_score_clean_air_is_100():
    assert health_score(1.0, 1.0, 27, False) == 100


def test_score_flame_is_zero():
    assert health_score(1.0, 1.0, 27, True) == 0


def test_score_heavy_smoke_is_danger():
    s = health_score(2.0, 1.0, 27, False)
    assert s == 45 and band(s) == "danger"


def test_score_mild_smoke_is_warn():
    assert health_score(1.6, 1.0, 27, False) == 73   # 100 - 27.5 = 72.5 -> rounds half up
    assert band(health_score(1.8, 1.0, 27, False)) == "warn"
    assert health_score(1.6, 1.0, 27, False) > health_score(1.8, 1.0, 27, False)


def test_score_bounds():
    assert health_score(9, 9, 99, False) == 0


def test_escalation():
    assert escalation_level(100, False, False, False) == 0
    assert escalation_level(60, False, False, False) == 1
    assert escalation_level(40, False, False, False) == 2
    assert escalation_level(100, False, True, False) == 2
    assert escalation_level(100, False, False, True) == 2
    assert escalation_level(100, True, False, False) == 3


# ---------- triage ----------
def test_haversine_known_distance():
    # 1 degree of latitude is about 111.2 km
    assert abs(haversine_km(12.0, 77.0, 13.0, 77.0) - 111.19) < 0.2


def test_fire_prefers_burns_unit_with_icu():
    r = choose_hospital(sos(), REG["hospitals"])
    assert r["chosen"]["burns_unit"] and r["chosen"]["icu_free"] >= 1


def test_severity3_never_picks_zero_icu():
    r = choose_hospital(sos(hazard="gas"), REG["hospitals"])
    assert r["chosen"]["icu_free"] >= 1


def test_relaxes_when_no_icu():
    hs = [{**h, "icu_free": 0} for h in REG["hospitals"]]
    r = choose_hospital(sos(hazard="gas"), hs)
    assert r["chosen"] is not None and "no free ICU bed anywhere" in r["relaxed"]


def test_blood_bank_needs_o_negative_for_fire():
    b = choose_blood_bank(sos(), REG["blood_banks"])
    assert b["units"]["O-"] >= 4


def test_responders_by_hazard():
    types = [r["type"] for r in choose_responders(sos(hazard="distress", severity=2), REG["responders"])]
    assert types == ["ambulance", "police"]
    none_free = [{**r, "status": "busy"} for r in REG["responders"]]
    assert choose_responders(sos(), none_free)[0]["status"] == "none available"


def test_triage_full():
    t = triage(sos(), REG)
    assert t["hospital"]["chosen"] and t["blood_bank"] and t["first_on_scene_min"] >= 1


# ---------- planner ----------
def _incident():
    s = sos()
    return {**s, "triage": triage(s, REG)}


def test_template_plan_mentions_decisions():
    inc = _incident()
    text = template_plan(inc)
    assert inc["triage"]["hospital"]["chosen"]["name"] in text and "O-" in text


def test_ollama_unreachable_returns_none(monkeypatch):
    monkeypatch.setattr("resq.config.OLLAMA_URL", "http://127.0.0.1:9")
    assert ollama_plan(_incident(), timeout=1) is None
