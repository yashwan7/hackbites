import json
import os
import sqlite3
import time
from contextlib import contextmanager
from pathlib import Path

from .security import GENESIS, canonical_json, compute_record_hash

SCHEMA = """
CREATE TABLE IF NOT EXISTS chain_tip(singleton INTEGER PRIMARY KEY,record_id INTEGER,digest TEXT);
CREATE TABLE IF NOT EXISTS state(id INTEGER PRIMARY KEY, data TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS devices(node TEXT PRIMARY KEY,last_seq INTEGER DEFAULT -1,last_seen REAL,sig_failures INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS readings(id INTEGER PRIMARY KEY,node TEXT,seq INTEGER,ts REAL,payload_json TEXT,sig TEXT,sig_ok INTEGER,prev_hash TEXT,record_hash TEXT UNIQUE,kind TEXT);
CREATE TABLE IF NOT EXISTS breathenet_telemetry(id INTEGER PRIMARY KEY,ts REAL,node TEXT,room_id TEXT,score REAL,hazard_state TEXT,snapshot TEXT);
CREATE TABLE IF NOT EXISTS rfid_badges(uid TEXT PRIMARY KEY,role TEXT CHECK(role IN ('RESPONDER','RESIDENT')),full_name TEXT,blood_group TEXT,allergies TEXT,room_id TEXT,updated_ts REAL);
CREATE TABLE IF NOT EXISTS rfid_logs(id INTEGER PRIMARY KEY,ts REAL,uid TEXT,role TEXT,action TEXT,response_time_s REAL,sig_ok INTEGER);
CREATE TABLE IF NOT EXISTS carbon_credits_ledger(id INTEGER PRIMARY KEY,ts REAL,tx_type TEXT,credits_amount REAL,inr_value REAL,counterparty TEXT,status TEXT,record_hash TEXT REFERENCES readings(record_hash));
CREATE UNIQUE INDEX IF NOT EXISTS one_receipt_per_hash ON carbon_credits_ledger(record_hash);
CREATE TABLE IF NOT EXISTS runs(id INTEGER PRIMARY KEY,mode TEXT,start REAL,stop REAL);
CREATE TABLE IF NOT EXISTS emissions(id INTEGER PRIMARY KEY,ts REAL,run_id INTEGER REFERENCES runs(id),power_w REAL,seconds REAL,kwh_used REAL,kwh_saved REAL,co2_avoided_kg REAL,derived_mitigation_hours REAL);
CREATE TABLE IF NOT EXISTS dc_intervals(
    id INTEGER PRIMARY KEY, ts REAL NOT NULL, run_id INTEGER REFERENCES runs(id),
    seconds REAL NOT NULL, wh REAL NOT NULL
);
CREATE INDEX IF NOT EXISTS by_dc_run ON dc_intervals(run_id);
CREATE INDEX IF NOT EXISTS by_run ON emissions(run_id);
CREATE TABLE IF NOT EXISTS factors(id TEXT PRIMARY KEY,value REAL);
INSERT OR IGNORE INTO factors VALUES('elec_in_grid_2024',0.716);
CREATE TABLE IF NOT EXISTS recs(id INTEGER PRIMARY KEY,ts REAL,source TEXT,answer TEXT);
CREATE TABLE IF NOT EXISTS response_incidents(
    id TEXT PRIMARY KEY,
    category TEXT NOT NULL,
    opened_at REAL NOT NULL,
    assigned_at REAL,
    acknowledged_at REAL,
    closed_at REAL,
    capsule_record_hash TEXT
);
CREATE INDEX IF NOT EXISTS response_incidents_opened ON response_incidents(opened_at DESC,id);
CREATE INDEX IF NOT EXISTS telemetry_by_node ON breathenet_telemetry(node,id);
CREATE INDEX IF NOT EXISTS telemetry_by_ts ON breathenet_telemetry(ts);
CREATE INDEX IF NOT EXISTS readings_by_kind ON readings(kind,id);
CREATE TABLE IF NOT EXISTS pharmacy_stock(
    pharmacy_id TEXT NOT NULL,
    item TEXT NOT NULL,
    category TEXT NOT NULL,
    quantity INTEGER NOT NULL CHECK(quantity >= 0),
    unit TEXT NOT NULL,
    source TEXT NOT NULL CHECK(source IN ('demo','reported')),
    reported_at REAL NOT NULL,
    PRIMARY KEY(pharmacy_id,item)
);
CREATE INDEX IF NOT EXISTS pharmacy_stock_by_category ON pharmacy_stock(category);
CREATE TABLE IF NOT EXISTS link_samples(
    id INTEGER PRIMARY KEY,
    node TEXT NOT NULL,
    seq INTEGER NOT NULL,
    device_ts REAL NOT NULL,
    gateway_ts REAL NOT NULL,
    rssi_dbm INTEGER,
    rtt_ms REAL,
    tx_attempts INTEGER,
    tx_fail_streak INTEGER,
    period_ms INTEGER,
    fw TEXT,
    schema INTEGER,
    queue INTEGER
);
CREATE INDEX IF NOT EXISTS link_samples_by_node ON link_samples(node,gateway_ts);
CREATE TABLE IF NOT EXISTS nxp_predictions(
    id INTEGER PRIMARY KEY,
    request_id INTEGER NOT NULL,
    node TEXT NOT NULL,
    window_start REAL NOT NULL,
    window_end REAL NOT NULL,
    sent_at REAL NOT NULL,
    received_at REAL,
    state TEXT NOT NULL,
    model_version TEXT,
    score_permille INTEGER,
    risk_permille INTEGER,
    confidence_permille INTEGER,
    request_line TEXT NOT NULL,
    response_line TEXT,
    error TEXT,
    source TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS nxp_predictions_by_node ON nxp_predictions(node,id);
CREATE TABLE IF NOT EXISTS casualties(
    id TEXT PRIMARY KEY,
    label TEXT NOT NULL,
    source TEXT NOT NULL CHECK(source IN ('sos','staff','drill')),
    incident_id TEXT,
    created_at REAL NOT NULL,
    onset_at REAL NOT NULL,
    lat REAL,
    lng REAL,
    status TEXT NOT NULL DEFAULT 'waiting',
    vitals_json TEXT NOT NULL DEFAULT '{}',
    vitals_at REAL,
    vitals_by TEXT,
    red_flags_json TEXT NOT NULL DEFAULT '[]',
    blood_group TEXT,
    notes TEXT
);
CREATE INDEX IF NOT EXISTS casualties_by_status ON casualties(status,created_at);
CREATE TABLE IF NOT EXISTS handoffs(
    id TEXT PRIMARY KEY,
    casualty_id TEXT NOT NULL REFERENCES casualties(id),
    hospital_id TEXT NOT NULL,
    hospital_name TEXT NOT NULL,
    prepared_at REAL NOT NULL,
    received_at REAL,
    packet_json TEXT NOT NULL,
    record_hash TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS handoffs_by_casualty ON handoffs(casualty_id,prepared_at);
CREATE TABLE IF NOT EXISTS reports(
    id TEXT PRIMARY KEY,
    kind TEXT NOT NULL,
    subject TEXT,
    created_at REAL NOT NULL,
    report_json TEXT NOT NULL,
    narrative TEXT,
    narrative_source TEXT NOT NULL,
    record_hash TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS incident_messages(
    id INTEGER PRIMARY KEY,
    incident_id TEXT,
    request_kind TEXT NOT NULL CHECK(request_kind IN ('sos','non_emergency')),
    role TEXT NOT NULL CHECK(role IN ('patient','staff')),
    language_code TEXT NOT NULL,
    original_text TEXT NOT NULL,
    english_text TEXT NOT NULL,
    translated_text TEXT NOT NULL,
    offline_fallback INTEGER NOT NULL DEFAULT 0,
    reviewed INTEGER NOT NULL DEFAULT 1,
    ts REAL NOT NULL
);
CREATE INDEX IF NOT EXISTS incident_messages_by_inc ON incident_messages(incident_id, id DESC);
CREATE TABLE IF NOT EXISTS incident_translations(
    incident_id TEXT NOT NULL,
    lang TEXT NOT NULL,
    report_json TEXT NOT NULL,
    numbers_preserved INTEGER NOT NULL,
    created_ts REAL NOT NULL,
    PRIMARY KEY(incident_id, lang)
);
CREATE VIEW IF NOT EXISTS events AS SELECT id,ts,kind,node,record_hash FROM readings WHERE kind!='sample';
"""
SCHEMA_VERSION = 6
_initialized = set()


def db_path(demo=False):
    configured_db = os.getenv("TRIARCH_DB")
    if configured_db:
        path = Path(configured_db)
    elif os.getenv("VERCEL") == "1":
        # Vercel functions cannot write to the deployed bundle. This database
        # is intentionally ephemeral for the hosted demo; use an external
        # database or TRIARCH_DB for durable operation.
        path = Path("/tmp/triarch.db")
    else:
        path = Path(__file__).resolve().parents[1] / "data/triarch.db"
    return path.with_name(path.stem + "-drill.db") if demo else path


@contextmanager
def session(demo=False, write=True):
    path = db_path(demo)
    path.parent.mkdir(parents=True, exist_ok=True)
    db = sqlite3.connect(path, timeout=8)
    db.row_factory = sqlite3.Row
    try:
        db.execute("PRAGMA foreign_keys=ON")
        if (
            path not in _initialized
            or db.execute("PRAGMA user_version").fetchone()[0] < SCHEMA_VERSION
        ):
            db.execute("PRAGMA journal_mode=WAL")
            db.executescript(SCHEMA + f"PRAGMA user_version={SCHEMA_VERSION};")
            # Additive column for databases created at schema 5.
            if "queue" not in {r[1] for r in db.execute("PRAGMA table_info(link_samples)")}:
                db.execute("ALTER TABLE link_samples ADD COLUMN queue INTEGER")
            db.execute(
                "INSERT OR IGNORE INTO chain_tip SELECT 1,id,record_hash FROM readings ORDER BY id DESC LIMIT 1"
            )
            if demo:
                db.executemany(
                    "INSERT OR IGNORE INTO rfid_badges VALUES(?,?,?,?,'','A',0)",
                    [
                        ("A001", "RESIDENT", "Demo resident", "O+"),
                        ("B002", "RESPONDER", "Demo warden", ""),
                    ],
                )
            db.commit()
            _initialized.add(path)
        db.execute("PRAGMA synchronous=NORMAL")
        db.execute("BEGIN IMMEDIATE" if write else "BEGIN")
        row = db.execute("SELECT data FROM state WHERE id=1").fetchone()
        state = (
            json.loads(row[0])
            if row
            else dict(
                source="simulated" if demo else "hardware",
                nodes={},
                base={},
                offline=False,
                score=None,
                hazard_state="WAITING",
                critical=0,
                clear=0,
                cmd=dict(fan_relay=0, servo_angle=0, auto_mode=True, hold=True),
                incident=None,
                badge=None,
            )
        )
        yield db, state
        if write:
            db.execute(
                "INSERT OR REPLACE INTO state VALUES(1,?)", (canonical_json(state),)
            )
        db.commit()
    finally:
        db.close()


def rows(db, sql, args=()):
    return [dict(r) for r in db.execute(sql, args)]


def append(db, kind, payload, node="gateway", seq=None, ts=None, sig="", ok=None):
    last = db.execute(
        "SELECT id,record_hash FROM readings ORDER BY id DESC LIMIT 1"
    ).fetchone()
    prev = last[1] if last else GENESIS
    if seq is None:
        seq = last[0] + 1 if last else 1
    if ts is None:
        ts = time.time()
    digest = compute_record_hash(prev, node, seq, ts, payload, sig)
    inserted = db.execute(
        "INSERT INTO readings(node,seq,ts,payload_json,sig,sig_ok,prev_hash,record_hash,kind) VALUES(?,?,?,?,?,?,?,?,?)",
        (node, seq, ts, canonical_json(payload), sig, ok, prev, digest, kind),
    )
    db.execute(
        "INSERT OR REPLACE INTO chain_tip VALUES(1,?,?)", (inserted.lastrowid, digest)
    )
    return digest


def verify(db, state):
    # Exercise the actual verifier on a modified in-memory copy. Never corrupt the audit file.
    prev, bad, count = GENESIS, None, 0
    for r in db.execute("SELECT * FROM readings ORDER BY id"):
        count += 1
        try:
            sig = r["sig"]
            if state.get("tamper") == r["id"]:
                sig = (chr(ord(sig[0]) ^ 1) + sig[1:]) if sig else "\x01"
            expected = compute_record_hash(
                prev, r["node"], r["seq"], r["ts"], json.loads(r["payload_json"]), sig
            )
            if r["prev_hash"] != prev or expected != r["record_hash"]:
                bad = bad or r["id"]
        except (ValueError, TypeError):
            bad = bad or r["id"]
        prev = r["record_hash"]
    tip = db.execute(
        "SELECT record_id,digest FROM chain_tip WHERE singleton=1"
    ).fetchone()
    if tip and (tip[0] != count or tip[1] != prev):
        bad = bad or count + 1
    # Check the spendable projection against its chained receipts as well.
    for r in db.execute("""SELECT r.id,r.payload_json,c.* FROM readings r LEFT JOIN carbon_credits_ledger c
                            ON c.record_hash=r.record_hash WHERE r.kind='credit'"""):
        if bad:
            break
        receipt = {
            k: r[k]
            for k in (
                "ts",
                "tx_type",
                "credits_amount",
                "inr_value",
                "counterparty",
                "status",
            )
        }
        if json.loads(r["payload_json"]) != receipt:
            bad = r["id"]
    orphan = db.execute(
        "SELECT r.id FROM carbon_credits_ledger c JOIN readings r ON r.record_hash=c.record_hash WHERE r.kind!='credit' LIMIT 1"
    ).fetchone()
    if orphan:
        bad = bad or orphan[0]
    return dict(
        valid=bad is None,
        tampered_record_id=bad,
        head=prev,
        count=count,
        simulation=bool(state.get("tamper")),
    )
