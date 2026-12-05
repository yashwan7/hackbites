"""Responder action plan: local Ollama model with a rule-based template fallback.

The model only WRITES the briefing from facts the rules already decided. If Ollama is not
running, is slow (timeout) or returns junk, the template is used and labelled 'rules'.
"""
import logging

import httpx

from resq import config

log = logging.getLogger("resq.planner")

HAZARD_WORDS = {
    "fire": "reported flame alert (requires inspection)",
    "gas": "reported relative air-sensor alert (not a gas identification)",
    "overload": "reported current-threshold alert (isolation unverified)",
    "distress": "reported distress trigger (not speech or scream recognition)",
}


def facts(inc: dict) -> dict:
    t = inc["triage"]
    h = t["hospital"]["chosen"]
    b = t["blood_bank"]
    return {
        "building": inc["bid"],
        "hazard": HAZARD_WORDS.get(inc["hazard"], inc["hazard"]),
        "severity": inc["severity"],
        "score": inc["score"],
        "inside": inc["inside"],
        "hospital": f"{h['name']} ({h['km']} km, ETA {h['eta_min']} min, ICU free {h['icu_free']})" if h else "none",
        "blood_bank": f"{b['name']} ({b['km']} km)" if b else "none",
        "responders": ", ".join(f"{r['type']} {r.get('id') or '(none free)'}"
                                + (f" ETA {r['eta_min']} min" if r.get('eta_min') else "")
                                for r in t["responders"]),
    }


def template_plan(inc: dict) -> str:
    f = facts(inc)
    lines = [
        f"1. Simulated unit assignment: {f['responders']}. No real dispatch.",
        f"2. Input: {f['hazard']}; prototype level {f['severity']}, index {f['score']}/100.",
        f"3. Reported check-in count: {f['inside']}; not a verified occupancy census.",
        f"4. Simulated hospital match: {f['hospital']}.",
        f"5. Simulated O- inventory match: {f['blood_bank']}; no request transmitted.",
    ]
    if inc["hazard"] == "gas":
        lines.append("6. Gas identity and concentration are unavailable from this relative sensor input.")
    elif inc["hazard"] == "fire":
        lines.append("6. Relay, ventilation and door positions have not been independently verified.")
    elif inc["hazard"] == "overload":
        lines.append("6. Load isolation has not been independently verified.")
    return "\n".join(lines)


def ollama_plan(inc: dict, timeout: float = None):
    f = facts(inc)
    prompt = (
        "Summarize a software emergency-response drill in at most 6 short numbered lines. "
        "All resources and assignments are simulated; no real dispatch or clinical advice. "
        "Never claim that power, ventilation or doors changed without feedback. "
        "Use only these facts; do not change the selected resources or invent numbers.\n"
        + "\n".join(f"- {k}: {v}" for k, v in f.items())
    )
    try:
        r = httpx.post(f"{config.OLLAMA_URL}/api/generate",
                       json={"model": config.OLLAMA_MODEL, "prompt": prompt, "stream": False,
                             "options": {"temperature": 0.2, "num_predict": 220}},
                       timeout=timeout or config.OLLAMA_TIMEOUT)
        r.raise_for_status()
        text = (r.json().get("response") or "").strip()
        if len(text) < 20:
            return None
        return text
    except Exception as e:
        log.info("Ollama unavailable (%s); using rule template", type(e).__name__)
        return None


def make_plan(inc: dict):
    text = ollama_plan(inc)
    if text:
        return text, "ai"
    return template_plan(inc), "rules"
