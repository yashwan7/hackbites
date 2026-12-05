"""Generate offline fixed-phrase translations and cached WAV audio using Sarvam AI."""

from __future__ import annotations

import asyncio
import base64
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from backend.merge_engine.sarvam_client import (  # noqa: E402
    LAUNCH_LANGUAGES,
    sarvam_enabled,
    sarvam_speak,
    sarvam_transcribe,
    sarvam_translate,
)
from backend.triarch_hub.lang import (  # noqa: E402
    FIXED_PHRASES,
    OFFLINE_MANIFEST_PATH,
    OFFLINE_PHRASES_DIR,
)


async def generate_cache() -> dict:
    if not sarvam_enabled():
        raise RuntimeError("Configure SARVAM_API_KEY and SARVAM_ALLOW_CLINICAL_DATA=true in .env first.")

    OFFLINE_PHRASES_DIR.mkdir(parents=True, exist_ok=True)
    manifest: dict = {"phrases": {}}

    for key, english in FIXED_PHRASES.items():
        lang_map: dict = {}
        for code in LAUNCH_LANGUAGES:
            if code == "en-IN":
                translated = english
                reviewed = True
            else:
                translated = await sarvam_translate(english, target=code, source="en-IN")
                reviewed = False
            spoken = await sarvam_speak(translated, code)
            wav_bytes = base64.b64decode(spoken["audio_base64"])
            wav_name = f"{key}_{code}.wav"
            (OFFLINE_PHRASES_DIR / wav_name).write_bytes(wav_bytes)
            lang_map[code] = {
                "text": translated,
                "audio_file": wav_name,
                "bytes": len(wav_bytes),
                "reviewed": reviewed,
            }
        manifest["phrases"][key] = {
            "english": english,
            "languages": lang_map,
        }

    OFFLINE_MANIFEST_PATH.write_text(
        json.dumps(manifest, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )
    return manifest


async def run_live_checks() -> None:
    sample_sentences = {
        "en-IN": "Room A staff check is complete and help is here.",
        "kn-IN": "Patient in Room A needs water and calm reassurance.",
        "hi-IN": "Nurse is arriving at Room A within two minutes.",
        "ta-IN": "Please stay seated while staff check Room A.",
        "te-IN": "Emergency bell checked and staff are on the way.",
    }
    print("=== Live Sarvam Per-Language Check (Fictional Sentences) ===")
    for code, english in sample_sentences.items():
        target_text = (
            english
            if code == "en-IN"
            else await sarvam_translate(english, target=code, source="en-IN")
        )
        tts = await sarvam_speak(target_text, code)
        wav = base64.b64decode(tts["audio_base64"])
        stt = await sarvam_transcribe(
            wav,
            filename=f"live_{code}.wav",
            content_type="audio/wav",
            language_code=code,
            mode="transcribe",
        )
        print(
            json.dumps(
                {
                    "lang": code,
                    "english_input": english,
                    "translated": target_text,
                    "tts_bytes": len(wav),
                    "stt_roundtrip": stt["transcript"],
                },
                ensure_ascii=False,
            )
        )


async def main() -> None:
    manifest = await generate_cache()
    total_bytes = sum(
        info["bytes"]
        for entry in manifest["phrases"].values()
        for info in entry["languages"].values()
    )
    print(f"Cached {len(manifest['phrases']) * len(LAUNCH_LANGUAGES)} WAVs ({total_bytes} bytes).")
    await run_live_checks()


if __name__ == "__main__":
    asyncio.run(main())
