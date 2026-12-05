"""Carbon-Mesh wire format. Only the signed payload is used for sensor decisions."""

import hashlib
import hmac
import json

GENESIS = "0" * 64


def canonical_json(value):
    return json.dumps(value, sort_keys=True, separators=(",", ":"), allow_nan=False)


def compute_hmac(key, node, seq, ts, payload):
    stamp = int(ts) if float(ts).is_integer() else f"{ts:.3f}"
    message = f"{node}|{seq}|{stamp}|{canonical_json(payload)}"
    return hmac.new(key.encode(), message.encode(), hashlib.sha256).hexdigest()


def compute_record_hash(prev, node, seq, ts, payload, sig):
    raw = f"{prev}:{node}:{seq}:{ts:.3f}:{canonical_json(payload)}:{sig}"
    return hashlib.sha256(raw.encode()).hexdigest()
