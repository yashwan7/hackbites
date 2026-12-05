"""Thin async client for Sarvam AI chat, speech-to-text, translate, and TTS endpoints."""

from __future__ import annotations

import asyncio
import base64
import binascii
import io
import json
import os
import re
import wave
from pathlib import Path

import httpx
from dotenv import load_dotenv

load_dotenv()

SARVAM_BASE = "https://api.sarvam.ai"
SARVAM_MODEL = os.getenv("SARVAM_MODEL", "sarvam-105b")
STT_MODEL = "saaras:v4"
TRANSLATE_MODEL = "mayura:v1"
TRANSLATE_LONG_MODEL = "sarvam-translate:v1"
TTS_MODEL = "bulbul:v3"
TTS_SPEAKER = "priya"

LAUNCH_LANGUAGES: dict[str, str] = {
    "en-IN": "English",
    "kn-IN": "Kannada",
    "hi-IN": "Hindi",
    "ta-IN": "Tamil",
    "te-IN": "Telugu",
}

MAX_AUDIO_BYTES = 5 * 1024 * 1024
MAX_AUDIO_SECONDS = 30.0
MAX_TRANSLATE_INPUT_CHARS = 6000
MAX_TTS_INPUT_CHARS = 5000
MAX_TTS_CHUNK_CHARS = 2500
RETRY_DELAY_S = 0.25

ALLOWED_AUDIO_MIME = frozenset({
    "audio/wav",
    "audio/x-wav",
    "audio/wave",
    "audio/vnd.wave",
    "audio/webm",
    "audio/ogg",
    "audio/mpeg",
    "audio/mp3",
    "audio/mp4",
    "audio/x-m4a",
    "audio/m4a",
    "audio/aac",
    "audio/flac",
    "application/ogg",
})
ALLOWED_AUDIO_EXT = frozenset({".wav", ".webm", ".ogg", ".mp3", ".m4a", ".mp4", ".aac", ".flac"})


class SarvamError(RuntimeError):
    """Safe domain error mapped to HTTP status codes without leaking credentials."""

    def __init__(self, message: str, status_code: int = 502):
        super().__init__(message)
        self.message = message
        self.status_code = status_code


def sarvam_configured() -> bool:
    """Return True when a non-empty Sarvam API key is configured in the environment."""
    return bool(os.getenv("SARVAM_API_KEY", "").strip())


def sarvam_consent_granted() -> bool:
    """Return True when explicit non-clinical/fictional Sarvam usage consent is enabled."""
    return os.getenv("SARVAM_ALLOW_CLINICAL_DATA", "false").lower() == "true"


def sarvam_enabled() -> bool:
    """Enable Sarvam only when credentials and explicit opt-in consent exist."""
    return sarvam_configured() and sarvam_consent_granted()


def require_sarvam_ready() -> None:
    """Raise SarvamError(503) if Sarvam is missing a key or consent flag."""
    if not sarvam_configured():
        raise SarvamError("Sarvam service not configured.", status_code=503)
    if not sarvam_consent_granted():
        raise SarvamError("Sarvam external processing consent is disabled.", status_code=503)


def _headers(json_body: bool = True) -> dict[str, str]:
    headers = {"api-subscription-key": os.getenv("SARVAM_API_KEY", "").strip()}
    if json_body:
        headers["Content-Type"] = "application/json"
    return headers


def validate_language(code: str, *, allow_auto: bool = False) -> str:
    """Validate and return a supported launch BCP-47 language code."""
    normalized = (code or "").strip()
    if allow_auto and normalized == "auto":
        return "auto"
    if normalized not in LAUNCH_LANGUAGES:
        raise SarvamError(
            f"Unsupported language code '{normalized}'. Supported: {', '.join(LAUNCH_LANGUAGES)}.",
            status_code=400,
        )
    return normalized


def validate_audio_upload(
    audio_bytes: bytes,
    filename: str | None,
    content_type: str | None,
    duration_s: float | None = None,
) -> tuple[str, str]:
    """Validate audio size, extension/MIME type, and maximum 30s recording duration."""
    if not audio_bytes:
        raise SarvamError("Audio file is empty.", status_code=400)
    if len(audio_bytes) > MAX_AUDIO_BYTES:
        raise SarvamError("Audio upload exceeds 5 MB limit.", status_code=413)

    base_mime = (content_type or "").split(";")[0].strip().lower()
    ext = Path(filename or "").suffix.lower()
    if base_mime and base_mime not in ALLOWED_AUDIO_MIME:
        if not (base_mime == "application/octet-stream" and ext in ALLOWED_AUDIO_EXT):
            raise SarvamError(f"Unsupported audio format '{base_mime}'.", status_code=415)
    elif not base_mime and ext not in ALLOWED_AUDIO_EXT:
        raise SarvamError("Unsupported or unrecognized audio file extension.", status_code=415)

    if duration_s is not None:
        if duration_s <= 0:
            raise SarvamError("Audio duration must be positive.", status_code=400)
        if duration_s > MAX_AUDIO_SECONDS:
            raise SarvamError("Recording exceeds 30 second maximum.", status_code=422)

    # Verify WAV duration directly from RIFF headers when WAV bytes are provided.
    if len(audio_bytes) >= 12 and audio_bytes[:4] == b"RIFF" and audio_bytes[8:12] == b"WAVE":
        try:
            with wave.open(io.BytesIO(audio_bytes), "rb") as wf:
                rate = wf.getframerate()
                frames = wf.getnframes()
        except (wave.Error, EOFError):
            raise SarvamError("Invalid WAV audio stream.", status_code=400) from None
        if rate > 0 and frames > 0 and (frames / rate) > MAX_AUDIO_SECONDS:
            raise SarvamError("WAV recording exceeds 30 second maximum.", status_code=422)

    safe_name = Path(filename or f"audio{ext or '.webm'}").name
    safe_mime = base_mime if base_mime and base_mime != "application/octet-stream" else "audio/wav"
    return safe_name, safe_mime


def split_sentences(text: str, max_chars: int) -> list[str]:
    """Split text along sentence boundaries so every chunk stays within max_chars."""
    cleaned = re.sub(r"[ \t]+", " ", (text or "").strip())
    if not cleaned:
        return []
    if len(cleaned) <= max_chars:
        return [cleaned]

    parts = [p.strip() for p in re.split(r"(?<=[.!?।॥\n])\s+", cleaned) if p.strip()]
    chunks: list[str] = []
    current = ""
    for part in parts:
        if len(part) > max_chars:
            if current:
                chunks.append(current)
                current = ""
            words = part.split(" ")
            buf = ""
            for w in words:
                if len(w) > max_chars:
                    if buf:
                        chunks.append(buf)
                        buf = ""
                    for i in range(0, len(w), max_chars):
                        chunks.append(w[i : i + max_chars])
                elif not buf:
                    buf = w
                elif len(buf) + 1 + len(w) <= max_chars:
                    buf = f"{buf} {w}"
                else:
                    chunks.append(buf)
                    buf = w
            if buf:
                current = buf
            continue

        if not current:
            current = part
        elif len(current) + 1 + len(part) <= max_chars:
            current = f"{current} {part}"
        else:
            chunks.append(current)
            current = part
    if current:
        chunks.append(current)
    return chunks


def extract_json(text: str) -> dict:
    """Parse a JSON object from plain or markdown-wrapped model output."""
    text = re.sub(r"^```(?:json)?|```$", "", text.strip(), flags=re.MULTILINE).strip()
    start, end = text.find("{"), text.rfind("}")
    if start == -1 or end == -1:
        raise ValueError("No JSON object found in model output")
    return json.loads(text[start : end + 1])


def _safe_upstream_detail(response: httpx.Response) -> str:
    try:
        payload = response.json()
    except ValueError:
        payload = None
    if isinstance(payload, dict):
        msg = payload.get("error") or payload.get("message") or payload.get("detail")
        if isinstance(msg, dict):
            msg = msg.get("message") or msg.get("detail")
        if isinstance(msg, str) and msg.strip():
            return msg.strip()[:160]
    return f"HTTP {response.status_code}"


async def _post_with_retry(
    path: str,
    *,
    timeout: float,
    json_payload: dict | None = None,
    data: dict | None = None,
    files: dict | None = None,
) -> dict:
    """POST to Sarvam with timeout protection and one retry on 429 or 5xx."""
    require_sarvam_ready()
    url = f"{SARVAM_BASE}{path}"
    headers = _headers(json_body=files is None)

    for attempt in range(2):
        try:
            async with httpx.AsyncClient(timeout=timeout) as client:
                if files is not None:
                    response = await client.post(url, headers=headers, data=data or {}, files=files)
                else:
                    response = await client.post(url, headers=headers, json=json_payload or {})
        except httpx.TimeoutException:
            raise SarvamError("Sarvam request timed out.", status_code=504) from None
        except httpx.RequestError:
            raise SarvamError("Translation unavailable (network error).", status_code=503) from None

        if response.status_code in (429,) or response.status_code >= 500:
            if attempt == 0:
                await asyncio.sleep(RETRY_DELAY_S)
                continue
            if response.status_code == 429:
                raise SarvamError("Sarvam rate limit reached. Please retry shortly.", status_code=429)
            raise SarvamError(
                f"Sarvam service unavailable ({_safe_upstream_detail(response)}).",
                status_code=502,
            )

        if response.status_code in (401, 403):
            raise SarvamError("Sarvam authentication failed.", status_code=response.status_code)
        if response.status_code >= 400:
            raise SarvamError(
                f"Sarvam rejected request: {_safe_upstream_detail(response)}",
                status_code=response.status_code,
            )

        try:
            return response.json()
        except ValueError:
            raise SarvamError("Invalid JSON response from Sarvam.", status_code=502) from None

    raise SarvamError("Sarvam service unavailable.", status_code=502)


async def sarvam_chat(
    system: str,
    user: str,
    *,
    json_mode: bool = False,
    max_tokens: int = 800,
    timeout: float = 15.0,
) -> str:
    body: dict = {
        "model": SARVAM_MODEL,
        "messages": [
            {"role": "system", "content": system},
            {"role": "user", "content": user},
        ],
        "temperature": 0.2,
        "max_tokens": max_tokens,
        "reasoning_effort": "low",
    }
    if json_mode:
        body["response_format"] = {"type": "json_object"}
    payload = await _post_with_retry("/v1/chat/completions", timeout=timeout, json_payload=body)
    content = payload["choices"][0]["message"].get("content") or ""
    return content.strip()


async def sarvam_translate(
    text: str,
    target: str = "hi-IN",
    source: str = "auto",
    *,
    model: str = TRANSLATE_MODEL,
    timeout: float = 15.0,
) -> str:
    """Translate text into target language, splitting long inputs on sentence boundaries."""
    target_code = validate_language(target)
    source_code = validate_language(source, allow_auto=True)
    cleaned = (text or "").strip()
    if not cleaned:
        raise SarvamError("Translation text cannot be empty.", status_code=400)
    if len(cleaned) > MAX_TRANSLATE_INPUT_CHARS:
        raise SarvamError(f"Text exceeds {MAX_TRANSLATE_INPUT_CHARS} character limit.", status_code=413)
    if source_code == target_code and source_code != "auto":
        return cleaned

    if model not in (TRANSLATE_MODEL, TRANSLATE_LONG_MODEL):
        raise SarvamError(f"Unsupported translation model '{model}'.", status_code=400)
    if model == TRANSLATE_LONG_MODEL and source_code == "auto":
        source_code = "en-IN"
    max_chunk = 2000 if model == TRANSLATE_LONG_MODEL else 1000

    chunks = split_sentences(cleaned, max_chunk)
    translated_parts: list[str] = []
    for chunk in chunks:
        data = await _post_with_retry(
            "/translate",
            timeout=timeout,
            json_payload={
                "input": chunk,
                "source_language_code": source_code,
                "target_language_code": target_code,
                "model": model,
            },
        )
        part = (data.get("translated_text") or "").strip()
        if not part:
            raise SarvamError("Empty translation returned by Sarvam.", status_code=502)
        translated_parts.append(part)
    return " ".join(translated_parts)


async def sarvam_transcribe(
    audio_bytes: bytes,
    filename: str | None = None,
    content_type: str | None = None,
    *,
    language_code: str | None = None,
    mode: str = "transcribe",
    duration_s: float | None = None,
    timeout: float = 25.0,
) -> dict:
    """Transcribe patient speech via Saaras v4 without retaining audio."""
    safe_name, safe_mime = validate_audio_upload(audio_bytes, filename, content_type, duration_s)
    if mode not in ("transcribe", "translate"):
        raise SarvamError(f"Unsupported transcription mode '{mode}'.", status_code=400)

    form_data = {"model": STT_MODEL, "mode": mode}
    if language_code and language_code != "auto":
        form_data["language_code"] = validate_language(language_code)

    payload = await _post_with_retry(
        "/speech-to-text",
        timeout=timeout,
        data=form_data,
        files={"file": (safe_name, audio_bytes, safe_mime)},
    )
    transcript = (payload.get("transcript") or "").strip()
    detected_lang = payload.get("language_code") or (
        form_data.get("language_code") or ("en-IN" if mode == "translate" else "auto")
    )
    return {
        "transcript": transcript,
        "language_code": detected_lang,
        "request_id": payload.get("request_id"),
    }


def _join_wav_chunks(wav_chunks: list[bytes]) -> bytes:
    """Concatenate PCM WAV chunks that share matching audio parameters."""
    if len(wav_chunks) == 1:
        return wav_chunks[0]
    out = io.BytesIO()
    params = None
    frames: list[bytes] = []
    for raw in wav_chunks:
        try:
            with wave.open(io.BytesIO(raw), "rb") as wf:
                cur_params = wf.getparams()
                if params is None:
                    params = cur_params
                elif (cur_params.nchannels, cur_params.sampwidth, cur_params.framerate) != (
                    params.nchannels,
                    params.sampwidth,
                    params.framerate,
                ):
                    raise SarvamError("Mismatched audio stream format across TTS chunks.", status_code=502)
                frames.append(wf.readframes(wf.getnframes()))
        except wave.Error:
            raise SarvamError("Invalid WAV audio returned by TTS.", status_code=502) from None
    if params is None:
        raise SarvamError("No audio data returned by TTS.", status_code=502)
    with wave.open(out, "wb") as dst:
        dst.setparams(params)
        for chunk in frames:
            dst.writeframes(chunk)
    return out.getvalue()


async def sarvam_speak(
    text: str,
    language_code: str,
    *,
    speaker: str = TTS_SPEAKER,
    model: str = TTS_MODEL,
    timeout: float = 20.0,
) -> dict:
    """Synthesize speech via Bulbul TTS (splitting long inputs safely) and return base64 WAV."""
    lang = validate_language(language_code)
    cleaned = (text or "").strip()
    if not cleaned:
        raise SarvamError("Speech text cannot be empty.", status_code=400)
    if len(cleaned) > MAX_TTS_INPUT_CHARS:
        raise SarvamError(f"Speech text exceeds {MAX_TTS_INPUT_CHARS} character limit.", status_code=413)

    chunks = split_sentences(cleaned, MAX_TTS_CHUNK_CHARS)
    raw_wavs: list[bytes] = []
    for chunk in chunks:
        data = await _post_with_retry(
            "/text-to-speech",
            timeout=timeout,
            json_payload={
                "text": chunk,
                "target_language_code": lang,
                "model": model,
                "speaker": speaker,
            },
        )
        audios = data.get("audios") or []
        if not audios or not isinstance(audios[0], str):
            raise SarvamError("Sarvam TTS returned no audio payload.", status_code=502)
        try:
            decoded = base64.b64decode(audios[0], validate=True)
        except (binascii.Error, ValueError):
            raise SarvamError("Sarvam TTS returned invalid base64 audio.", status_code=502) from None
        raw_wavs.append(decoded)

    combined = _join_wav_chunks(raw_wavs)
    return {
        "audio_base64": base64.b64encode(combined).decode("ascii"),
        "mime_type": "audio/wav",
        "language_code": lang,
        "speaker": speaker,
        "model": model,
    }
