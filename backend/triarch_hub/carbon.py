import math
import os
import time

from fastapi import HTTPException

from .database import append, rows

FACTOR = 0.716
RATE = float(os.getenv("TRIARCH_CREDITS_PER_KG", "10"))
PRICE = 10
BASE = float(os.getenv("TRIARCH_BASELINE_W", "120"))
OCCUPANTS = int(os.getenv("TRIARCH_OCCUPANTS", "4"))


def baseline(db):
    return db.execute("""SELECT sum(power_w*seconds)/nullif(sum(seconds),0) FROM emissions
        WHERE run_id=(SELECT id FROM runs WHERE mode='baseline' AND stop IS NOT NULL ORDER BY id DESC LIMIT 1)""").fetchone()[
        0
    ]


def receipt(db, kind, amount, party, status):
    tx = {
        "ts": time.time(),
        "tx_type": kind,
        "credits_amount": float(amount),
        "inr_value": float(amount * PRICE),
        "counterparty": party,
        "status": status,
    }
    digest = append(db, "credit", tx)
    db.execute(
        "INSERT INTO carbon_credits_ledger(ts,tx_type,credits_amount,inr_value,counterparty,status,record_hash) VALUES(?,?,?,?,?,?,?)",
        (*tx.values(), digest),
    )
    return dict(**tx, record_hash=digest)


def _finite_number(value):
    return (
        isinstance(value, (int, float))
        and not isinstance(value, bool)
        and math.isfinite(value)
    )


def measure(db, s, p, ts):
    # Integrate once per current sample. Do not credit outages or warm-up.
    previous = s.get("meter")
    voltage_v = p.get("voltage_v")
    current_a = p.get("current_a")
    if (
        not _finite_number(ts)
        or ts < 0
        or p.get("ready", True) is not True
        or p.get("meter_ok") is not True
        or p.get("dc") is not True
        or not _finite_number(voltage_v)
        or not 0 < voltage_v <= 250
        or not _finite_number(current_a)
        or not 0 <= current_a <= 100
    ):
        s.pop("meter", None)
        return
    watts = float(voltage_v) * float(current_a)
    if not math.isfinite(watts) or watts < 0:
        s.pop("meter", None)
        return
    ts = float(ts)
    if previous and _finite_number(previous.get("ts")) and ts < previous["ts"]:
        return
    s["meter"] = {
        "ts": ts,
        "power_w": watts,
        "verified_dc": True,
        "score": s["score"],
        "mitigating": bool(
            p.get("fan_actual")
            or s["nodes"].get("node_breathe_1", {}).get("servo_actual")
        ),
    }
    if (
        not previous
        or not previous.get("verified_dc")
        or not _finite_number(previous.get("ts"))
    ):
        return
    dt = ts - float(previous["ts"])
    if not 0 < dt <= 15:
        return
    # Assign evidence only when the sample pair fits the active period.
    run = db.execute("SELECT id,mode,start FROM runs WHERE stop IS NULL").fetchone()
    if run and (not _finite_number(run["start"]) or float(previous["ts"]) < float(run["start"])):
        run = None
    if db.execute("SELECT 1 FROM dc_intervals WHERE ts=?", (ts,)).fetchone():
        return
    db.execute(
        "INSERT INTO dc_intervals(ts,run_id,seconds,wh) VALUES(?,?,?,?)",
        (ts, run["id"] if run else None, dt, watts * dt / 3600.0),
    )
    ref = baseline(db)
    saved = (
        0
        if (run and run["mode"] == "baseline")
        or (ref is None and s["source"] != "simulated")
        else max(0, (BASE if ref is None else ref) - watts) * dt / 3600000
    )
    kg = saved * FACTOR
    improving = (
        previous["score"] is not None
        and s["score"] is not None
        and previous["score"] < 70
        and s["score"] > previous["score"]
    )
    hours = (
        dt * OCCUPANTS / 3600
        if s["source"] == "simulated"
        and improving
        and previous["mitigating"]
        and s["cmd"]["auto_mode"]
        else 0
    )
    db.execute(
        "INSERT INTO emissions VALUES(NULL,?,?,?,?,?,?,?,?)",
        (
            ts,
            run[0] if run else None,
            watts,
            dt,
            watts * dt / 3600000,
            saved,
            kg,
            hours,
        ),
    )
    if kg and s["source"] == "simulated":
        receipt(db, "MINT", kg * RATE * 0.7, "Building", "AVAILABLE")
        receipt(db, "NGO_SPLIT", kg * RATE * 0.3, "Resilience fund", "ALLOCATED")


def summary(db, s):
    ref = baseline(db)
    totals = dict(
        db.execute(
            "SELECT coalesce(sum(kwh_used),0) kwh_used,coalesce(sum(kwh_saved),0) kwh_saved,coalesce(sum(co2_avoided_kg),0) co2_avoided_kg,coalesce(sum(derived_mitigation_hours),0) derived_mitigation_hours FROM emissions"
        ).fetchone()
    )
    from .breathenet_engine import fresh

    meter = s.get("meter")
    watts = meter["power_w"] if meter and fresh(s, meter) else None
    return dict(
        **totals,
        power_w=watts,
        baseline_power_w=BASE if ref is None and s["source"] == "simulated" else ref,
        baseline_source=("configured" if s["source"] == "simulated" else "unavailable")
        if ref is None
        else "measured run",
        factor=FACTOR,
        factor_id="elec_in_grid_2024",
        occupants=OCCUPANTS if s["source"] == "simulated" else None,
    )


def wallet(db):
    totals = dict(
        db.execute(
            "SELECT tx_type,sum(credits_amount) FROM carbon_credits_ledger GROUP BY tx_type"
        )
    )
    user, fund = totals.get("MINT", 0), totals.get("NGO_SPLIT", 0)
    available = max(0, user - totals.get("SELL", 0) - totals.get("RETIRE", 0))
    return {
        "total_credits": user + fund,
        "user_70_pct": user,
        "resilience_30_pct": fund,
        "available": available,
        "inr_value": available * PRICE,
        "credits_per_kg": RATE,
        "price": PRICE,
        "transactions": rows(
            db,
            "SELECT * FROM carbon_credits_ledger WHERE tx_type IN ('SELL','RETIRE') ORDER BY id DESC LIMIT 40",
        ),
    }


def transact(db, credits, buyer, action):
    if not buyer.strip() or credits > wallet(db)["available"]:
        raise HTTPException(
            409,
            "Enter a counterparty and an amount within the available building balance.",
        )
    return receipt(
        db, action, credits, buyer.strip(), "SOLD" if action == "SELL" else "RETIRED"
    )


def compare(db):
    return rows(
        db,
        """SELECT r.*,sum(e.power_w*seconds)/nullif(sum(seconds),0) mean_w,sum(kwh_used) kwh_used,
        sum(kwh_saved) kwh_saved FROM runs r LEFT JOIN emissions e ON r.id=e.run_id GROUP BY r.id ORDER BY r.id DESC LIMIT 20""",
    )
