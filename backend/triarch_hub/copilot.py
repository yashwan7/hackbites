"""Ollama may select relevant verified statements. It cannot invent readings or instructions."""

import json
import os

import httpx

from . import carbon, incidents
from .breathenet_engine import public_room


async def answer(question, domain, context, offline):
    allowed = {k: v for k, v in context.items() if domain in ("ALL", k)}
    q = question.lower()
    relevant = [
        k
        for k, terms in {
            "AIR": ["air", "room", "temperature", "fan", "shade", "score", "gas"],
            "CARBON": ["carbon", "energy", "credit", "wallet", "power"],
            "EMERGENCY": [
                "sos",
                "dispatch",
                "hospital",
                "emergency",
                "alarm",
                "response",
            ],
        }.items()
        if any(t in q for t in terms) and k in allowed
    ]
    keys = relevant or list(allowed)
    source = "deterministic_local"
    if not offline:
        model = os.getenv("OLLAMA_MODEL", "llama3.2:3b")
        try:
            async with httpx.AsyncClient(timeout=3, trust_env=False) as client:
                response = await client.post(
                    os.getenv("OLLAMA_HOST", "http://127.0.0.1:11434").rstrip("/")
                    + "/api/generate",
                    json={
                        "model": model,
                        "stream": False,
                        "format": "json",
                        "options": {"temperature": 0, "num_predict": 60},
                        "prompt": 'Select relevant sections for this question. Return JSON {"sections":["AIR"]} using only these keys. '
                        + json.dumps(list(allowed))
                        + " Question: "
                        + question,
                    },
                )
                selected = json.loads(response.raise_for_status().json()["response"])[
                    "sections"
                ]
                if (
                    isinstance(selected, list)
                    and selected
                    and all(k in allowed for k in selected)
                ):
                    keys = list(dict.fromkeys(selected))
                    source = "ollama:" + model + " / verified local facts"
        except (httpx.HTTPError, ValueError, KeyError, TypeError):
            pass
    return {
        "answer": "\n\n".join(allowed[k] for k in keys),
        "evaluation_source": source,
    }


def facts(db, state):
    if state["source"] != "simulated":
        from .station import snapshot

        view = snapshot(db, state)
        difference = view["energy"]["comparison_wh"]
        return {
            "AIR": "Room A · " + view["hazard"] + ". Physical controls held.",
            "EMERGENCY": (
                "Local SOS active." if view["active_id"] else "No open SOS recorded."
            )
            + " External dispatch is unavailable.",
            "CARBON": "A comparable pair of measured fan periods is unavailable."
            if difference is None
            else f"Model fan baseline minus comparison over measured time: {difference:.5f} Wh.",
        }
    s = public_room(state)
    c = carbon.summary(db, s)
    w = carbon.wallet(db)
    d = incidents.coordinator(s["source"] == "simulated").get_state()
    cmd = s["cmd"]
    room = f"Room A is {s['hazard_state'].lower().replace('_', ' ')}. "
    room += (
        f"Score {s['score']}/100. "
        if s["score"] is not None
        else "A complete current score is unavailable. "
    )
    room += (
        "Actuation is on hold."
        if cmd["hold"]
        else f"Requested fan {'on' if cmd['fan_relay'] else 'off'}, shade {cmd['servo_angle']}°."
    )
    emergency = "No open room SOS. Dispatch and capacity are simulated."
    if s["incident"]:
        emergency = f"Open SOS for {s['incident']['capsule']['red_flags'][0]}. Follow the site emergency plan and contact local emergency services from safety. No external call was made. Nearest listed demo hospital is {d['hospitals'][0]['name']}. Confirm actual availability independently."
    return {
        "AIR": room,
        "EMERGENCY": emergency,
        "CARBON": f"Estimated savings are {c['kwh_saved']:.6f} kWh against {c['baseline_power_w']:.1f} W, or {c['co2_avoided_kg']:.6f} kg CO₂e. The building has {w['available']:.6f} demo credits. These have no cash value.",
    }
