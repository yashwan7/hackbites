"""Six link-health metrics per ESP32 node, computed on the gateway.

Inputs are signed packets only: the gateway receipt time plus optional link fields the
node reports in its signed payload (see docs/SENSOR_CONTRACT.md). Nothing is estimated
from assumed ranges; a metric whose inputs are missing is ``None``.

Definitions (also returned by the API so the UI and the NXP request use one statistic):

- ``rssi_dbm``: mean of ``rssi_dbm`` reported in the window (ESP32 ``WiFi.RSSI()``).
- ``pdr``: delivered packets / transmit attempts. Attempts come from the node's
  cumulative ``tx_attempts`` counter (method ``counters``). Without counters but with a
  declared ``period_ms`` the denominator is the expected packet count (method ``period``).
- ``rtt_ms``: mean of ``rtt_ms`` (round trip of the node's previous accepted POST).
- ``jitter_ms``: mean absolute difference of consecutive reported ``rtt_ms`` values.
- ``max_loss_burst``: largest ``tx_fail_streak`` (consecutive failed attempts before a
  delivered packet); with ``period`` only, largest receipt gap in whole periods minus one.
- ``availability``: fraction of the window during which the node counted as fresh, i.e.
  each delivered packet covers the time until the next one, at most ``FRESH_S`` seconds
  (the same 20 s freshness rule the room view uses).
"""

import os
import statistics
import time

from .breathenet_engine import N1, N2
from .database import rows

FRESH_S = 20.0
WINDOW_S = float(os.getenv("TRIARCH_LINK_WINDOW_S", "60"))
NODES = (N1, N2)
LINK_FIELDS = ("rssi_dbm", "rtt_ms", "tx_attempts", "tx_fail_streak", "period_ms", "fw", "schema_version", "queue")

DEFINITIONS = {
    "rssi_dbm": "Mean ESP32 Wi-Fi RSSI reported in signed packets (dBm).",
    "pdr": "Delivered packets / transmit attempts (node counters) or / expected packets (declared period).",
    "rtt_ms": "Mean round-trip time of the node's previous accepted POST (ms).",
    "jitter_ms": "Mean absolute difference of consecutive RTT values (ms).",
    "max_loss_burst": "Largest run of consecutive failed transmit attempts in the window.",
    "availability": "Fraction of the window the node was fresh (each packet covers up to 20 s).",
}


def record(db, node, seq, device_ts, gateway_ts, payload):
    db.execute(
        "INSERT INTO link_samples(node,seq,device_ts,gateway_ts,rssi_dbm,rtt_ms,tx_attempts,tx_fail_streak,period_ms,fw,schema,queue)"
        " VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
        (node, seq, device_ts, gateway_ts, *(payload.get(k) for k in LINK_FIELDS)),
    )


def _mean(values):
    values = [v for v in values if v is not None]
    return statistics.fmean(values) if values else None


def window(db, node, end, span=WINDOW_S):
    start = end - span
    inside = rows(
        db,
        "SELECT * FROM link_samples WHERE node=? AND gateway_ts>? AND gateway_ts<=? ORDER BY gateway_ts,id",
        (node, start, end),
    )
    before = db.execute(
        "SELECT * FROM link_samples WHERE node=? AND gateway_ts<=? ORDER BY gateway_ts DESC,id DESC LIMIT 1",
        (node, start),
    ).fetchone()
    before = dict(before) if before else None
    last = inside[-1] if inside else before
    result = {
        "node": node,
        "window_start": start,
        "window_end": end,
        "window_s": span,
        "sample_count": len(inside),
        "last_seen": last["gateway_ts"] if last else None,
        "fw": last["fw"] if last else None,
        "schema": last["schema"] if last else None,
        "queue": last["queue"] if last else None,
        "status": "NO_DATA" if last is None else "REPORTING" if end - last["gateway_ts"] <= FRESH_S else "STALE",
        "metrics": dict.fromkeys(DEFINITIONS),
        "methods": dict.fromkeys(DEFINITIONS),
    }
    if last is None:
        return result
    m, how = result["metrics"], result["methods"]

    rssi = _mean(r["rssi_dbm"] for r in inside)
    if rssi is not None:
        m["rssi_dbm"], how["rssi_dbm"] = round(rssi, 1), "reported"
    rtts = [r["rtt_ms"] for r in inside if r["rtt_ms"] is not None]
    if rtts:
        m["rtt_ms"], how["rtt_ms"] = round(statistics.fmean(rtts), 2), "reported"
    if len(rtts) >= 2:
        m["jitter_ms"] = round(statistics.fmean(abs(b - a) for a, b in zip(rtts, rtts[1:])), 2)
        how["jitter_ms"] = "mean_abs_diff"

    # Delivery ratio and loss bursts: prefer the node's own counters.
    chain = ([before] if before else []) + inside
    counters = [r["tx_attempts"] for r in chain]
    if inside and all(c is not None for c in counters) and all(b >= a for a, b in zip(counters, counters[1:])):
        attempts = counters[-1] - counters[0] + (0 if before else 1)
        if attempts > 0:
            m["pdr"], how["pdr"] = round(min(1.0, len(inside) / attempts), 4), "counters"
    streaks = [r["tx_fail_streak"] for r in inside if r["tx_fail_streak"] is not None]
    if streaks:
        m["max_loss_burst"], how["max_loss_burst"] = max(streaks), "counters"
    period = next((r["period_ms"] for r in reversed(chain) if r["period_ms"]), None)
    if period:
        p = period / 1000
        if m["pdr"] is None:
            expected = max(1, int(span // p))
            m["pdr"], how["pdr"] = round(min(1.0, len(inside) / expected), 4), "period"
        if m["max_loss_burst"] is None:
            times = [r["gateway_ts"] for r in chain] + [end]
            gaps = [b - a for a, b in zip(times, times[1:])]
            m["max_loss_burst"] = max(0, max(round(g / p) - 1 for g in gaps)) if gaps else 0
            how["max_loss_burst"] = "period"

    covered = 0.0
    for i, r in enumerate(chain):
        nxt = chain[i + 1]["gateway_ts"] if i + 1 < len(chain) else end
        a, b = max(start, r["gateway_ts"]), min(end, r["gateway_ts"] + FRESH_S, nxt)
        covered += max(0.0, b - a)
    m["availability"], how["availability"] = round(covered / span, 4), "freshness"
    return result


def windows(db, end=None, span=WINDOW_S):
    end = time.time() if end is None else end
    return [window(db, n, end, span) for n in NODES]


# --- NXP request/response (TRIARCH-LINK/1, TRIARCH-PRED/1; firmware/nxp-connectivity) ---

STATE = {"ready": None, "insufficient": "INSUFFICIENT_DATA", "model_unavailable": "MODEL_UNAVAILABLE"}


def request_line(request_id, w):
    """Fixed-point request in the firmware's units; -1 marks an unavailable input."""
    m = w["metrics"]

    def fx(value, factor):
        return -1 if value is None else int(round(value * factor))

    return " ".join(
        str(x)
        for x in (
            "TRIARCH-LINK/1",
            request_id,
            int(w["window_start"] * 1000),
            int(w["window_end"] * 1000),
            max(1, w["sample_count"]),
            fx(m["rssi_dbm"], 1000),
            fx(m["pdr"], 1000),
            fx(m["rtt_ms"], 1000),
            fx(m["jitter_ms"], 1000),
            -1 if m["max_loss_burst"] is None else min(65535, m["max_loss_burst"]),
            fx(m["availability"], 1000),
        )
    )


def parse_prediction(line):
    """Strict TRIARCH-PRED/1 parser. Returns a dict or None."""
    parts = line.strip().split(" ")
    if len(parts) != 7 or parts[0] != "TRIARCH-PRED/1" or parts[3] not in STATE:
        return None
    try:
        rid = int(parts[1])
        nums = [int(x) for x in parts[4:]]
    except ValueError:
        return None
    if not 0 <= rid < 2**32 or not parts[2].isprintable() or not 0 < len(parts[2]) <= 32:
        return None
    ready = parts[3] == "ready"
    if any((not 0 <= v <= 1000) if ready else v != -1 for v in nums):
        return None
    return {
        "request_id": rid,
        "model_version": parts[2],
        "firmware_state": parts[3],
        # The firmware result has no class label; a label needs an approved model (PRED/2).
        "state": STATE[parts[3]] or "UNLABELLED",
        "score_permille": nums[0] if ready else None,
        "risk_permille": nums[1] if ready else None,
        "confidence_permille": nums[2] if ready else None,
    }


def simulated_nxp(line):
    """Drill stand-in for the board: the same answers the disabled-model firmware gives."""
    parts = line.split(" ")
    rid = parts[1]
    if any(p == "-1" for p in parts[5:]):
        return f"TRIARCH-PRED/1 {rid} none insufficient -1 -1 -1"
    return f"TRIARCH-PRED/1 {rid} none model_unavailable -1 -1 -1"


def store_prediction(db, node, w, rid, sent_at, req, resp, source, error=None, received_at=None):
    parsed = parse_prediction(resp) if resp else None
    if resp and parsed is None and error is None:
        error = "malformed_response"
    db.execute(
        "INSERT INTO nxp_predictions(request_id,node,window_start,window_end,sent_at,received_at,state,model_version,"
        "score_permille,risk_permille,confidence_permille,request_line,response_line,error,source)"
        " VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
        (
            rid, node, w["window_start"], w["window_end"], sent_at, received_at,
            parsed["state"] if parsed else "NO_RESPONSE", parsed["model_version"] if parsed else None,
            parsed and parsed["score_permille"], parsed and parsed["risk_permille"], parsed and parsed["confidence_permille"],
            req, resp, error, source,
        ),
    )
    return parsed


def latest_predictions(db):
    out = {}
    for n in NODES:
        last = db.execute("SELECT * FROM nxp_predictions WHERE node=? ORDER BY id DESC LIMIT 1", (n,)).fetchone()
        valid = db.execute(
            "SELECT * FROM nxp_predictions WHERE node=? AND state IN ('HEALTHY','DEGRADING','CRITICAL') ORDER BY id DESC LIMIT 1",
            (n,),
        ).fetchone()
        out[n] = {"last": dict(last) if last else None, "last_valid": dict(valid) if valid else None}
    return out
