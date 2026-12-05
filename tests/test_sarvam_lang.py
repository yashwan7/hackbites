"""Unit tests for Sarvam AI multilingual backend, validation, caching, and offline SOS safety."""

from __future__ import annotations

import base64
import io
import json
import sqlite3
import wave
from pathlib import Path

import httpx
import pytest
from fastapi.testclient import TestClient

from backend.merge_engine import sarvam_client
from backend.merge_engine.service import app
from backend.triarch_hub import lang


def _make_wav(seconds: float = 0.2, rate: int = 8000) -> bytes:
    buf = io.BytesIO()
    with wave.open(buf, "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(rate)
        wf.writeframes(b"\x00\x00" * int(rate * seconds))
    return buf.getvalue()


@pytest.fixture(autouse=True)
def isolated_env(tmp_path, monkeypatch):
    monkeypatch.setenv("TRIARCH_DB", str(tmp_path / "triarch.db"))
    monkeypatch.setenv("SARVAM_API_KEY", "sk_test_fake_unit_key_000000")
    monkeypatch.setenv("SARVAM_ALLOW_CLINICAL_DATA", "true")
    monkeypatch.delenv("TRIARCH_OPERATOR_TOKEN", raising=False)
    monkeypatch.setattr(sarvam_client, "RETRY_DELAY_S", 0.0)
    lang.lang_limiter.reset()
    yield


_ORIG_ASYNC_CLIENT = httpx.AsyncClient


def _patch_httpx(monkeypatch, handler):
    transport = httpx.MockTransport(handler)

    class FakeAsyncClient(_ORIG_ASYNC_CLIENT):
        def __init__(self, *args, **kwargs):
            kwargs["transport"] = transport
            super().__init__(*args, **kwargs)

    monkeypatch.setattr(httpx, "AsyncClient", FakeAsyncClient)


def test_lang_status_reports_languages_and_ready():
    with TestClient(app) as client:
        res = client.get("/api/lang/status")
    assert res.status_code == 200
    body = res.json()
    assert body["enabled"] is True
    assert [x["code"] for x in body["languages"]] == ["en-IN", "kn-IN", "hi-IN", "ta-IN", "te-IN"]


def test_translate_success_and_long_text_splitting(monkeypatch):
    calls = []

    def handler(request: httpx.Request) -> httpx.Response:
        assert request.headers["api-subscription-key"] == "sk_test_fake_unit_key_000000"
        body = json.loads(request.content.decode())
        calls.append(body)
        return httpx.Response(200, json={"translated_text": f"[kn]{body['input']}"})

    _patch_httpx(monkeypatch, handler)
    long_text = ("Patient needs water. " * 70).strip()
    assert len(long_text) > 1000

    with TestClient(app) as client:
        res = client.post(
            "/api/lang/translate",
            json={"text": long_text, "target_language_code": "kn-IN", "source_language_code": "en-IN"},
        )
    assert res.status_code == 200
    assert len(calls) >= 2
    assert all(len(c["input"]) <= 1000 for c in calls)
    assert res.json()["disclaimer"] == lang.DISCLAIMER_TEXT


def test_retry_once_on_429_then_succeeds(monkeypatch):
    attempts = {"n": 0}

    def handler(_request: httpx.Request) -> httpx.Response:
        attempts["n"] += 1
        if attempts["n"] == 1:
            return httpx.Response(429, json={"message": "Rate limit"})
        return httpx.Response(200, json={"translated_text": "सहायता आ रही है"})

    _patch_httpx(monkeypatch, handler)
    with TestClient(app) as client:
        res = client.post(
            "/api/lang/translate",
            json={"text": "Help is coming", "target_language_code": "hi-IN"},
        )
    assert res.status_code == 200
    assert attempts["n"] == 2
    assert res.json()["translated_text"] == "सहायता आ रही है"


def test_translate_upstream_errors_never_leak_key(monkeypatch):
    secret = "sk_test_fake_unit_key_000000"

    for status, expected in [(401, 401), (403, 403), (429, 429)]:
        def handler(_req, code=status):
            return httpx.Response(code, json={"error": "rejected"})

        _patch_httpx(monkeypatch, handler)
        with TestClient(app) as client:
            res = client.post("/api/lang/translate", json={"text": "Hello", "target_language_code": "ta-IN"})
        assert res.status_code == expected
        assert secret not in res.text

    def timeout_handler(_req):
        raise httpx.ReadTimeout("timed out")

    _patch_httpx(monkeypatch, timeout_handler)
    with TestClient(app) as client:
        res = client.post("/api/lang/translate", json={"text": "Hello", "target_language_code": "te-IN"})
    assert res.status_code == 504
    assert secret not in res.text


def test_transcribe_validation_and_english_pair(monkeypatch):
    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/speech-to-text":
            return httpx.Response(200, json={"transcript": "ನನಗೆ ನೀರು ಬೇಕು", "language_code": "kn-IN"})
        return httpx.Response(200, json={"translated_text": "I need water"})

    _patch_httpx(monkeypatch, handler)
    wav_ok = _make_wav(0.2)
    wav_long = _make_wav(31.0, rate=1000)

    with TestClient(app) as client:
        # Consent required
        no_consent = client.post(
            "/api/lang/transcribe",
            data={"language_code": "kn-IN", "consent": "false"},
            files={"file": ("clip.wav", wav_ok, "audio/wav")},
        )
        assert no_consent.status_code == 400

        # Over 30s WAV rejected without calling Sarvam
        too_long = client.post(
            "/api/lang/transcribe",
            data={"language_code": "kn-IN", "consent": "true"},
            files={"file": ("long.wav", wav_long, "audio/wav")},
        )
        assert too_long.status_code == 422

        # Over 5 MB rejected
        huge = client.post(
            "/api/lang/transcribe",
            data={"consent": "true"},
            files={"file": ("big.webm", b"0" * (5 * 1024 * 1024 + 1), "audio/webm")},
        )
        assert huge.status_code == 413

        # Happy path transcribes & translates to English
        ok = client.post(
            "/api/lang/transcribe",
            data={"language_code": "kn-IN", "consent": "true", "duration_s": "2.4"},
            files={"file": ("clip.wav", wav_ok, "audio/wav")},
        )
        assert ok.status_code == 200
        data = ok.json()
        assert data["original_text"] == "ನನಗೆ ನೀರು ಬೇಕು"
        assert data["english_text"] == "I need water"
        assert data["language_code"] == "kn-IN"


def test_speak_uses_target_language_code_and_bulbul_v3(monkeypatch):
    wav_b64 = base64.b64encode(_make_wav(0.1)).decode("ascii")
    seen = {}

    def handler(request: httpx.Request) -> httpx.Response:
        seen.update(json.loads(request.content.decode()))
        return httpx.Response(200, json={"audios": [wav_b64]})

    _patch_httpx(monkeypatch, handler)
    with TestClient(app) as client:
        res = client.post("/api/lang/speak", json={"text": "ಸಹಾಯ ಬರುತ್ತಿದೆ", "language_code": "kn-IN"})
    assert res.status_code == 200
    assert seen["target_language_code"] == "kn-IN"
    assert seen["model"] == "bulbul:v3"
    assert seen["speaker"] == "priya"
    assert res.json()["audio_base64"] == wav_b64


def test_messages_attach_to_sos_without_audio_and_sos_works_offline(tmp_path, monkeypatch):
    monkeypatch.setenv("SARVAM_API_KEY", "")

    with TestClient(app) as client:
        # Missing key returns 503 on language endpoints, but SOS alert MUST STILL SUCCEED.
        fail_lang = client.post("/api/lang/translate", json={"text": "Hello", "target_language_code": "kn-IN"})
        assert fail_lang.status_code == 503

        sos_res = client.post("/api/breathenet/sos?demo=1")
        assert sos_res.status_code == 200
        inc_id = sos_res.json()["capsule"]["patient_id"]

        msg_res = client.post(
            "/api/lang/messages?demo=1",
            json={
                "role": "patient",
                "request_kind": "sos",
                "language_code": "kn-IN",
                "original_text": "ನನಗೆ ಉಸಿರಾಟಕ್ಕೆ ತೊಂದರೆಯಾಗುತ್ತಿದೆ",
                "english_text": "I am having trouble breathing",
            },
        )
        assert msg_res.status_code == 201
        assert msg_res.json()["incident_id"] == inc_id

        listed = client.get(f"/api/lang/messages?demo=1&incident_id={inc_id}")
        assert len(listed.json()["messages"]) == 1

    # Confirm raw DB schema has zero audio columns stored
    db = sqlite3.connect(tmp_path / "triarch-drill.db")
    cols = [r[1] for r in db.execute("PRAGMA table_info(incident_messages)")]
    assert "audio" not in " ".join(cols).lower()
    db.close()


def test_operator_token_and_rate_limit(monkeypatch):
    monkeypatch.setenv("TRIARCH_OPERATOR_TOKEN", "op-secret-123")
    with TestClient(app) as client:
        denied = client.post("/api/lang/translate", json={"text": "Hi", "target_language_code": "hi-IN"})
        assert denied.status_code == 401
        denied_sos = client.post("/api/breathenet/sos?demo=1")
        assert denied_sos.status_code == 401

    monkeypatch.delenv("TRIARCH_OPERATOR_TOKEN")
    monkeypatch.setattr(lang.lang_limiter, "limit", 2)

    def handler(_req):
        return httpx.Response(200, json={"translated_text": "नमस्ते"})

    _patch_httpx(monkeypatch, handler)
    with TestClient(app) as client:
        assert client.post("/api/lang/translate", json={"text": "Hi", "target_language_code": "hi-IN"}).status_code == 200
        assert client.post("/api/lang/translate", json={"text": "Hi", "target_language_code": "hi-IN"}).status_code == 200
        limited = client.post("/api/lang/translate", json={"text": "Hi", "target_language_code": "hi-IN"})
        assert limited.status_code == 429


def test_translated_report_preserves_numbers_and_gracefully_degrades(monkeypatch):
    def ok_handler(request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content.decode())
        return httpx.Response(200, json={"translated_text": f"[hi] {body['input']}"})

    _patch_httpx(monkeypatch, ok_handler)
    with TestClient(app) as client:
        sos_res = client.post("/api/breathenet/sos?demo=1")
        inc_id = sos_res.json()["capsule"]["patient_id"]

        tr_res = client.get(f"/api/response/incidents/{inc_id}/report/translated?demo=1&lang=hi-IN")
        assert tr_res.status_code == 200
        payload = tr_res.json()
        assert payload["original"]["incident"]["id"] == inc_id
        assert payload["disclaimer"] == lang.DISCLAIMER_TEXT
        assert payload["numbers_preserved"] is True
        assert payload["original"]["integrity"]["ledger_status"] == "verified"

        # Cached read succeeds even offline
        monkeypatch.setenv("SARVAM_API_KEY", "")
        cached = client.get(f"/api/response/incidents/{inc_id}/report/translated?demo=1&lang=hi-IN")
        assert cached.status_code == 200
        assert cached.json()["translation_source"] == "sarvam_cached"

        # Uncached language degrades gracefully to original record + Translation unavailable
        degraded = client.get(f"/api/response/incidents/{inc_id}/report/translated?demo=1&lang=ta-IN")
        assert degraded.status_code == 200
        assert degraded.json()["translation_available"] is False
        assert degraded.json()["original"]["incident"]["id"] == inc_id
        assert "Translation unavailable" in degraded.json()["disclaimer"]


def test_offline_phrase_fallback_when_sarvam_offline(tmp_path, monkeypatch):
    offline_dir = tmp_path / "offline_phrases"
    offline_dir.mkdir()
    wav_bytes = _make_wav(0.15)
    (offline_dir / "help_coming_kn-IN.wav").write_bytes(wav_bytes)
    manifest = {
        "phrases": {
            "help_coming": {
                "english": "Help is coming",
                "languages": {
                    "kn-IN": {
                        "text": "ಸಹಾಯ ಬರುತ್ತಿದೆ",
                        "audio_file": "help_coming_kn-IN.wav",
                        "reviewed": False,
                    }
                },
            }
        }
    }
    (offline_dir / "manifest.json").write_text(json.dumps(manifest), encoding="utf-8")
    monkeypatch.setattr(lang, "OFFLINE_PHRASES_DIR", offline_dir)
    monkeypatch.setattr(lang, "OFFLINE_MANIFEST_PATH", offline_dir / "manifest.json")
    monkeypatch.setenv("SARVAM_API_KEY", "")

    with TestClient(app) as client:
        res = client.post("/api/lang/speak", json={"text": "Help is coming", "language_code": "kn-IN"})
    assert res.status_code == 200
    body = res.json()
    assert body["source"] == "offline_cache"
    assert body["reviewed"] is False
    assert base64.b64decode(body["audio_base64"]) == wav_bytes
