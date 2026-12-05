"""SOS signing and replay protection.

Why a fixed-format string instead of signing JSON: ESP32 (ArduinoJson) and Python print
floats and key order differently, so the same packet would produce different bytes and the
HMAC would never match. Both sides build this exact string instead:

    sos_id|bid|lat(5 dp)|lon(5 dp)|hazard|severity|score|inside|ts|seq

C equivalent on the ESP32:
    snprintf(buf, sizeof buf, "%s|%s|%.5f|%.5f|%s|%d|%d|%d|%lu|%lu",
             sos_id, bid, lat, lon, hazard, severity, score, inside, ts, seq);
Then HMAC-SHA256(key, buf) with mbedtls, printed as 64 lowercase hex characters.
"""
import hashlib
import hmac
import math
import re
import threading
import time


def sos_signing_string(p: dict) -> str:
    return "{}|{}|{:.5f}|{:.5f}|{}|{}|{}|{}|{}|{}".format(
        p["sos_id"], p["bid"], float(p["lat"]), float(p["lon"]), p["hazard"],
        int(p["severity"]), int(p["score"]), int(p["inside"]), int(p["ts"]), int(p["seq"]),
    )


def sign_sos(p: dict, key: bytes) -> str:
    return hmac.new(key, sos_signing_string(p).encode(), hashlib.sha256).hexdigest()


def verify_sos(p: dict, key: bytes) -> bool:
    if not valid_sos_fields(p):
        return False
    try:
        expected = sign_sos(p, key)
    except (KeyError, TypeError, ValueError, OverflowError):
        return False
    given = p.get("hmac")
    return (isinstance(given, str) and re.fullmatch(r"[0-9a-fA-F]{64}", given) is not None
            and hmac.compare_digest(expected, given.lower()))


def valid_sos_fields(p: dict) -> bool:
    """Validate before canonicalization; do not truncate floats into signed integers."""
    if not isinstance(p, dict):
        return False
    bid = p.get("bid")
    if not isinstance(bid, str) or not re.fullmatch(r"[A-Za-z0-9_-]{1,32}", bid):
        return False
    for name, lo, hi in (("seq", 0, 2**32 - 1), ("ts", 0, 2**32 - 1),
                         ("severity", 2, 3), ("score", 0, 100), ("inside", 0, 100000)):
        value = p.get(name)
        if type(value) is not int or not lo <= value <= hi:
            return False
    if p.get("sos_id") != f"{bid}-{p['seq']}" or p.get("hazard") not in ("gas", "fire", "overload", "distress"):
        return False
    for name, limit in (("lat", 90), ("lon", 180)):
        value = p.get(name)
        if type(value) not in (int, float) or not math.isfinite(value) or not -limit <= value <= limit:
            return False
    return True


def hash_tag(uid: str, key: bytes) -> str:
    """RFID UIDs are personal data: only a keyed hash ever leaves the node (first 16 hex chars)."""
    return hmac.new(key, uid.upper().encode(), hashlib.sha256).hexdigest()[:16]


class ReplayGuard:
    """Classifies each signed SOS by its (bid, seq).

    new    -> first time we see this seq and it is higher than the last one: process it.
    retry  -> same packet again within `window` seconds of the previous copy (a node re-sends
              every 5 s until it gets the ack): re-send the ack only, never dispatch twice.
    replay -> reused seq with a different sos_id, a seq not higher than the last one, or a copy of
              an old packet arriving after a quiet gap longer than `window` (captured and re-sent
              by an attacker): reject.
    """

    def __init__(self, window: float = 30.0, memory: int = 256, clock=time.time):
        self._last = {}
        self._seen = {}
        self._window = window
        self._memory = memory
        self._clock = clock
        self._lock = threading.Lock()

    def check(self, bid: str, seq: int, sos_id: str) -> str:
        now = self._clock()
        with self._lock:
            seen = self._seen.setdefault(bid, {})
            if seq in seen:
                first_id, last_time = seen[seq]
                if first_id == sos_id and now - last_time <= self._window:
                    seen[seq] = (first_id, now)
                    return "retry"
                return "replay"
            if seq <= self._last.get(bid, -1):
                return "replay"
            self._last[bid] = seq
            seen[seq] = (sos_id, now)
            if len(seen) > self._memory:
                for old in sorted(seen)[: len(seen) - self._memory]:
                    del seen[old]
            return "new"
