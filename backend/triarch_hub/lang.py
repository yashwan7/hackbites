"""Multilingual communication helpers, rate limits, report translation, and offline phrase cache."""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import os
import re
import threading
import time
from collections import defaultdict, deque
from pathlib import Path
from typing import Literal

from fastapi import HTTPException, Request

from backend.merge_engine.sarvam_client import (
    LAUNCH_LANGUAGES,
    SarvamError,
    sarvam_configured,
    sarvam_consent_granted,
    sarvam_enabled,
    sarvam_speak,
    sarvam_transcribe,
    sarvam_translate,
    validate_language,
)

from . import incident_archive
from .security import canonical_json

DISCLAIMER_TEXT = "Machine translation, verify with staff"
OFFLINE_PHRASES_DIR = Path(__file__).resolve().parent / "offline_phrases"
OFFLINE_MANIFEST_PATH = OFFLINE_PHRASES_DIR / "manifest.json"

FIXED_PHRASES: dict[str, str] = {
    "help_coming": "Help is coming",
    "in_pain": "Are you in pain?",
    "press_button": "Press the button if you need us",
}

LANGUAGE_META = [
    {"code": "en-IN", "name": "English", "native": "English"},
    {"code": "kn-IN", "name": "Kannada", "native": "ಕನ್ನಡ"},
    {"code": "hi-IN", "name": "Hindi", "native": "हिन्दी"},
    {"code": "ta-IN", "name": "Tamil", "native": "தமிழ்"},
    {"code": "te-IN", "name": "Telugu", "native": "తెలుగు"},
]

CATEGORY_LABELS = {
    "smoke": "Smoke exposure",
    "fire": "Active flame",
    "panic": "Panic button",
    "manual": "Manual SOS",
    "unknown": "Room alert",
}
STATUS_LABELS = {
    "open": "Open — awaiting acknowledgement",
    "acknowledged": "Acknowledged — room check pending",
    "resolved": "Resolved after room check",
}

_NUMBER_RE = re.compile(r"\d+(?:[.,:/-]\d+)*")


class SlidingWindowLimiter:
    """Thread-safe per-client sliding window rate limiter for outbound AI calls."""

    def __init__(self, limit: int = 30, window_s: float = 60.0):
        self.limit = limit
        self.window_s = window_s
        self._hits: dict[str, deque[float]] = defaultdict(deque)
        self._lock = threading.Lock()

    def check(self, client_key: str) -> None:
        now = time.monotonic()
        cutoff = now - self.window_s
        with self._lock:
            bucket = self._hits[client_key]
            while bucket and bucket[0] <= cutoff:
                bucket.popleft()
            if len(bucket) >= self.limit:
                raise HTTPException(
                    status_code=429,
                    detail="Too many language requests. Please wait a moment before retrying.",
                    headers={"Retry-After": str(int(self.window_s))},
                )
            bucket.append(now)

    def reset(self) -> None:
        with self._lock:
            self._hits.clear()


lang_limiter = SlidingWindowLimiter(limit=30, window_s=60.0)


def _client_key(request: Request) -> str:
    if request.client is None:
        return "asgi_local"
    return request.client.host or "unknown"


def require_operator(request: Request) -> None:
    """Enforce operator token (if configured) and loopback safety across protected routes."""
    configured_token = os.getenv("TRIARCH_OPERATOR_TOKEN", "").strip()
    if configured_token:
        auth = request.headers.get("authorization", "")
        bearer = auth[7:].strip() if auth.lower().startswith("bearer ") else ""
        provided = request.headers.get("x-operator-token", "").strip() or bearer
        if not provided or not hmac.compare_digest(provided, configured_token):
            raise HTTPException(status_code=401, detail="Operator token required.")
        return

    host = _client_key(request)
    allow_lan = os.getenv("TRIARCH_ALLOW_LAN", "false").lower() == "true"
    if not allow_lan and host not in ("127.0.0.1", "::1", "localhost", "testclient", "asgi_local"):
        raise HTTPException(status_code=403, detail="Operator actions require loopback or TRIARCH_OPERATOR_TOKEN.")


def rate_limit_lang(request: Request) -> None:
    lang_limiter.check(_client_key(request))


def extract_numbers(text: str) -> list[str]:
    """Return numeric tokens in appearance order to verify translation preservation."""
    return _NUMBER_RE.findall(text or "")


def verify_numbers_preserved(originals: list[str], translated: list[str]) -> tuple[bool, list[str]]:
    """Verify every numeric token in original text survives translation."""
    expected: list[str] = []
    for item in originals:
        expected.extend(extract_numbers(item))
    if not expected:
        return True, []

    translated_blob = " ".join(translated)
    present = extract_numbers(translated_blob)
    remaining = list(present)
    missing: list[str] = []
    for token in expected:
        if token in remaining:
            remaining.remove(token)
        else:
            missing.append(token)
    return len(missing) == 0, missing


def load_offline_manifest() -> dict:
    """Load pre-generated local phrase translations and WAV manifest if available."""
    if not OFFLINE_MANIFEST_PATH.exists():
        return {"phrases": {}}
    try:
        data = json.loads(OFFLINE_MANIFEST_PATH.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else {"phrases": {}}
    except (OSError, ValueError):
        return {"phrases": {}}


def lookup_offline_phrase(text: str, lang: str) -> dict | None:
    """Return cached local audio + review status if text matches an offline fixed phrase."""
    manifest = load_offline_manifest()
    phrases = manifest.get("phrases") or {}
    norm_input = (text or "").strip().lower()
    for key, entry in phrases.items():
        if not isinstance(entry, dict):
            continue
        english = (entry.get("english") or FIXED_PHRASES.get(key, "")).strip().lower()
        langs = entry.get("languages") or {}
        lang_entry = langs.get(lang)
        if not isinstance(lang_entry, dict):
            continue
        candidate_text = (lang_entry.get("text") or "").strip().lower()
        if norm_input and norm_input not in (english, candidate_text):
            continue
        wav_name = lang_entry.get("audio_file")
        wav_path = (OFFLINE_PHRASES_DIR / wav_name) if wav_name else None
        audio_b64 = None
        if wav_path and wav_path.exists():
            try:
                audio_b64 = base64.b64encode(wav_path.read_bytes()).decode("ascii")
            except OSError:
                audio_b64 = None
        return {
            "phrase_key": key,
            "english": entry.get("english") or FIXED_PHRASES.get(key, ""),
            "translated_text": lang_entry.get("text") or "",
            "audio_base64": audio_b64,
            "mime_type": "audio/wav" if audio_b64 else None,
            "reviewed": bool(lang_entry.get("reviewed", False)),
            "disclaimer": (
                "Verified by staff"
                if lang_entry.get("reviewed", False)
                else "Unreviewed offline phrase — verify with native speaker"
            ),
            "source": "offline_cache",
        }
    return None


def status_summary() -> dict:
    manifest = load_offline_manifest()
    phrases_meta = []
    manifest_phrases = manifest.get("phrases") or {}
    for key, english in FIXED_PHRASES.items():
        entry = manifest_phrases.get(key) or {}
        langs = {}
        for code in LAUNCH_LANGUAGES:
            item = (entry.get("languages") or {}).get(code) or {}
            wav_name = item.get("audio_file")
            has_wav = bool(wav_name and (OFFLINE_PHRASES_DIR / wav_name).exists())
            langs[code] = {
                "text": item.get("text") or (english if code == "en-IN" else ""),
                "audio_ready": has_wav,
                "reviewed": bool(item.get("reviewed", code == "en-IN")),
            }
        phrases_meta.append({"key": key, "english": english, "languages": langs})

    return {
        "enabled": sarvam_enabled(),
        "configured": sarvam_configured(),
        "consent_granted": sarvam_consent_granted(),
        "requires_operator_token": bool(os.getenv("TRIARCH_OPERATOR_TOKEN", "").strip()),
        "languages": LANGUAGE_META,
        "offline_phrases_ready": any(
            any(info["audio_ready"] for info in p["languages"].values()) for p in phrases_meta
        ),
        "fixed_phrases": phrases_meta,
        "disclaimer": DISCLAIMER_TEXT,
    }


async def process_patient_speech(
    audio_bytes: bytes,
    filename: str | None,
    content_type: str | None,
    language_code: str | None = None,
    duration_s: float | None = None,
) -> dict:
    """Transcribe patient speech and produce an English translation for staff."""
    requested_lang = None if not language_code or language_code == "auto" else validate_language(language_code)
    stt = await sarvam_transcribe(
        audio_bytes,
        filename=filename,
        content_type=content_type,
        language_code=requested_lang,
        mode="transcribe",
        duration_s=duration_s,
    )
    transcript = stt["transcript"]
    detected = stt["language_code"] or requested_lang or "en-IN"
    if detected not in LAUNCH_LANGUAGES:
        detected = requested_lang or "auto"

    if not transcript:
        raise SarvamError("No speech detected in the recording.", status_code=422)

    if detected == "en-IN":
        return {
            "language_code": "en-IN",
            "language_label": LAUNCH_LANGUAGES["en-IN"],
            "original_text": transcript,
            "english_text": transcript,
            "translation_available": True,
            "disclaimer": None,
        }

    english_text = transcript
    translation_available = True
    try:
        english_text = await sarvam_translate(transcript, target="en-IN", source=detected)
    except SarvamError:
        translation_available = False
        english_text = ""

    return {
        "language_code": detected,
        "language_label": LAUNCH_LANGUAGES.get(detected, detected),
        "original_text": transcript,
        "english_text": english_text,
        "translation_available": translation_available,
        "disclaimer": DISCLAIMER_TEXT if translation_available else "Translation unavailable",
    }


async def speak_with_cache(text: str, language_code: str, prefer_cache: bool = False) -> dict:
    """Generate TTS audio via Sarvam or return pre-generated offline phrase audio."""
    lang = validate_language(language_code)
    cached = lookup_offline_phrase(text, lang)
    if prefer_cache and cached and cached["audio_base64"]:
        return cached
    try:
        spoken = await sarvam_speak(text, lang)
        spoken["source"] = "sarvam"
        spoken["reviewed"] = True
        spoken["disclaimer"] = DISCLAIMER_TEXT
        return spoken
    except SarvamError:
        if cached and cached["audio_base64"]:
            return cached
        raise


def save_message(
    db,
    *,
    incident_id: str | None,
    request_kind: Literal["sos", "non_emergency"],
    role: Literal["patient", "staff"],
    language_code: str,
    original_text: str,
    english_text: str,
    translated_text: str,
    offline_fallback: bool = False,
    reviewed: bool = True,
) -> dict:
    """Persist only text transcript/translation records — never raw patient audio."""
    lang = validate_language(language_code)
    ts = time.time()
    cur = db.execute(
        """INSERT INTO incident_messages(
               incident_id, request_kind, role, language_code,
               original_text, english_text, translated_text,
               offline_fallback, reviewed, ts
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
        (
            incident_id,
            request_kind,
            role,
            lang,
            original_text.strip(),
            english_text.strip(),
            translated_text.strip(),
            int(bool(offline_fallback)),
            int(bool(reviewed)),
            ts,
        ),
    )
    return {
        "id": cur.lastrowid,
        "incident_id": incident_id,
        "request_kind": request_kind,
        "role": role,
        "language_code": lang,
        "language_label": LAUNCH_LANGUAGES[lang],
        "original_text": original_text.strip(),
        "english_text": english_text.strip(),
        "translated_text": translated_text.strip(),
        "offline_fallback": bool(offline_fallback),
        "reviewed": bool(reviewed),
        "ts": ts,
        "disclaimer": DISCLAIMER_TEXT if role == "staff" or lang != "en-IN" else None,
    }


def list_messages(db, incident_id: str | None = None, limit: int = 50) -> list[dict]:
    limit = max(1, min(limit, 200))
    if incident_id:
        sql = "SELECT * FROM incident_messages WHERE incident_id=? ORDER BY id DESC LIMIT ?"
        args = (incident_id, limit)
    else:
        sql = "SELECT * FROM incident_messages ORDER BY id DESC LIMIT ?"
        args = (limit,)
    rows_out = []
    for row in db.execute(sql, args):
        lang = row["language_code"]
        rows_out.append({
            "id": row["id"],
            "incident_id": row["incident_id"],
            "request_kind": row["request_kind"],
            "role": row["role"],
            "language_code": lang,
            "language_label": LAUNCH_LANGUAGES.get(lang, lang),
            "original_text": row["original_text"],
            "english_text": row["english_text"],
            "translated_text": row["translated_text"],
            "offline_fallback": bool(row["offline_fallback"]),
            "reviewed": bool(row["reviewed"]),
            "ts": row["ts"],
            "disclaimer": DISCLAIMER_TEXT if row["role"] == "staff" or lang != "en-IN" else None,
        })
    return list(reversed(rows_out))


def _report_fingerprint(original: incident_archive.IncidentReport) -> str:
    raw = canonical_json({
        "status": original.incident.status,
        "labels": [item.label for item in original.timeline],
    })
    return hashlib.sha256(raw.encode()).hexdigest()[:16]


def prepare_translated_report(db, state, incident_id: str, lang: str) -> dict | None:
    """Read original report and return either a ready payload or fields pending translation."""
    target_lang = validate_language(lang)
    original = incident_archive.get_report(db, state, incident_id)
    if original is None:
        return None
    orig_dict = original.model_dump()
    if target_lang == "en-IN":
        return {
            "ready": True,
            "payload": {
                "schema_version": 1,
                "language": "en-IN",
                "language_label": LAUNCH_LANGUAGES["en-IN"],
                "translation_available": True,
                "translation_source": "original",
                "disclaimer": None,
                "numbers_preserved": True,
                "missing_numbers": [],
                "original": orig_dict,
                "translated": {
                    "category_label": CATEGORY_LABELS[original.incident.category],
                    "status_label": STATUS_LABELS[original.incident.status],
                    "timeline_labels": [item.label for item in original.timeline],
                },
            },
        }

    fingerprint = _report_fingerprint(original)
    cached_row = db.execute(
        "SELECT report_json, numbers_preserved FROM incident_translations WHERE incident_id=? AND lang=?",
        (incident_id, target_lang),
    ).fetchone()
    if cached_row:
        try:
            cached = json.loads(cached_row["report_json"])
            if cached.get("fingerprint") == fingerprint:
                return {
                    "ready": True,
                    "payload": {
                        "schema_version": 1,
                        "language": target_lang,
                        "language_label": LAUNCH_LANGUAGES[target_lang],
                        "translation_available": True,
                        "translation_source": "sarvam_cached",
                        "disclaimer": DISCLAIMER_TEXT,
                        "numbers_preserved": bool(cached_row["numbers_preserved"]),
                        "missing_numbers": cached.get("missing_numbers", []),
                        "original": orig_dict,
                        "translated": cached["translated"],
                    },
                }
        except (ValueError, KeyError, TypeError):
            pass

    source_fields = [
        CATEGORY_LABELS[original.incident.category],
        STATUS_LABELS[original.incident.status],
        *[item.label for item in original.timeline],
    ]
    return {
        "ready": False,
        "target_lang": target_lang,
        "fingerprint": fingerprint,
        "source_fields": source_fields,
        "original": orig_dict,
    }


async def translate_prepared_report(prepared: dict) -> dict:
    """Translate report strings outside any SQLite transaction, preserving all numbers."""
    target_lang = prepared["target_lang"]
    source_fields = prepared["source_fields"]
    orig_dict = prepared["original"]
    translated_fields: list[str] = []
    try:
        for text in source_fields:
            translated_fields.append(
                await sarvam_translate(text, target=target_lang, source="en-IN")
            )
    except SarvamError:
        return {
            "store": False,
            "payload": {
                "schema_version": 1,
                "language": target_lang,
                "language_label": LAUNCH_LANGUAGES[target_lang],
                "translation_available": False,
                "translation_source": "unavailable",
                "disclaimer": "Translation unavailable",
                "numbers_preserved": True,
                "missing_numbers": [],
                "original": orig_dict,
                "translated": None,
            },
        }

    ok_nums, missing_nums = verify_numbers_preserved(source_fields, translated_fields)
    translated_payload = {
        "category_label": translated_fields[0],
        "status_label": translated_fields[1],
        "timeline_labels": translated_fields[2:],
    }
    return {
        "store": True,
        "fingerprint": prepared["fingerprint"],
        "missing_numbers": missing_nums,
        "numbers_preserved": ok_nums,
        "payload": {
            "schema_version": 1,
            "language": target_lang,
            "language_label": LAUNCH_LANGUAGES[target_lang],
            "translation_available": True,
            "translation_source": "sarvam",
            "disclaimer": DISCLAIMER_TEXT,
            "numbers_preserved": ok_nums,
            "missing_numbers": missing_nums,
            "original": orig_dict,
            "translated": translated_payload,
        },
    }


def store_translated_report(db, incident_id: str, lang: str, completed: dict) -> None:
    """Persist translated projection separately from immutable incident/ledger records."""
    stored_blob = canonical_json({
        "fingerprint": completed["fingerprint"],
        "missing_numbers": completed["missing_numbers"],
        "translated": completed["payload"]["translated"],
    })
    db.execute(
        """INSERT INTO incident_translations(incident_id, lang, report_json, numbers_preserved, created_ts)
           VALUES (?, ?, ?, ?, ?)
           ON CONFLICT(incident_id, lang) DO UPDATE SET
               report_json=excluded.report_json,
               numbers_preserved=excluded.numbers_preserved,
               created_ts=excluded.created_ts""",
        (incident_id, lang, stored_blob, int(completed["numbers_preserved"]), time.time()),
    )
