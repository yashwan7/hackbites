"""The shared contract: MQTT topic names and message field lists.

The standalone MQTT lab's gateway, city console and simulator match this file.
Physical firmware uses the root integration contract until an adapter is validated.
If you change anything here, update CONTRACT.md and tell the whole team.
"""
import math

HAZARDS = ("gas", "fire", "overload", "distress")


def t_env(b: str) -> str:
    return f"resq/{b}/r1/env"


def t_power(b: str) -> str:
    return f"resq/{b}/r1/power"


def t_people(b: str) -> str:
    return f"resq/{b}/people"


def t_alert(b: str) -> str:
    return f"resq/{b}/alert"


def t_status(b: str, node: str) -> str:
    return f"resq/{b}/{node}/status"


def t_cmd(b: str) -> str:
    return f"resq/{b}/cmd"   # {"cmd":"reset"} | {"cmd":"overload"}  (ESP32 #1 forwards to FRDM)


T_SOS = "resq/city/sos"
T_ACK = "resq/city/ack"

NODES = ("frdm", "esp1", "esp2")

ENV_FIELDS = ("mq135", "mq3", "temp", "hum", "sound", "lux", "flame", "score", "level", "relay_on", "ts")
POWER_FIELDS = ("amps", "overload", "ts")
PEOPLE_FIELDS = ("inside", "event", "tag_hash", "ts")
ALERT_FIELDS = ("hazard", "level", "actions", "ts")
SOS_FIELDS = ("sos_id", "bid", "lat", "lon", "hazard", "severity", "score", "inside", "ts", "seq", "hmac")
ACK_FIELDS = ("sos_id", "hospital", "blood_bank", "eta_min", "responders")


def missing_fields(payload: dict, fields: tuple) -> list:
    return [f for f in fields if f not in payload]


def valid_environment(payload) -> bool:
    """Reject malformed lab telemetry before it can poison the live snapshot."""
    if not isinstance(payload, dict) or missing_fields(payload, ENV_FIELDS):
        return False
    for name in ("mq135", "mq3", "temp", "hum", "sound", "lux", "ts"):
        value = payload[name]
        if type(value) not in (int, float) or not math.isfinite(value):
            return False
    return (payload["mq135"] >= 0 and payload["mq3"] >= 0 and payload["ts"] >= 0
            and 0 <= payload["hum"] <= 100 and 0 <= payload["sound"] <= 100
            and 0 <= payload["lux"] <= 1000
            and type(payload["score"]) is int and 0 <= payload["score"] <= 100
            and type(payload["level"]) is int and 0 <= payload["level"] <= 3
            and type(payload["flame"]) is bool and type(payload["relay_on"]) is bool)
