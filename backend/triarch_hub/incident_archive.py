"""Mode-isolated incident history and the version 1 report projection."""

import json
import logging
from datetime import UTC, datetime
from sqlite3 import Error as SQLiteError
from typing import Literal

from pydantic import BaseModel

from backend.merge_engine.capsule_security import verify_capsule

from .database import verify
from .security import canonical_json

logger = logging.getLogger(__name__)

Category = Literal["smoke", "fire", "panic", "manual", "unknown"]
EventKind = Literal["opened", "unit_assigned", "acknowledged", "resolved"]

CATEGORIES: dict[str, Category] = {
    "SMOKE_GAS_EXPOSURE": "smoke",
    "ACTIVE_FLAME": "fire",
    "PANIC_BUTTON": "panic",
    "MANUAL_SOS": "manual",
}
OPENING_LABELS = {
    "smoke": "Smoke SOS opened",
    "fire": "Fire SOS opened",
    "panic": "Panic SOS opened",
    "manual": "Manual SOS opened",
    "unknown": "SOS opened",
}
TRANSITIONS = {
    "unit_assigned": ("assigned_at", "Demo ambulance assigned"),
    "acknowledged": ("acknowledged_at", "Staff acknowledged"),
    "resolved": ("closed_at", "Alarm cleared"),
}


class IncidentSummary(BaseModel):
    id: str
    status: Literal["open", "acknowledged", "resolved"]
    opened_at: str
    closed_at: str | None
    category: Category


class TimelineItem(BaseModel):
    timestamp: str
    kind: EventKind
    label: str


class ReportIntegrity(BaseModel):
    capsule_signature_valid: bool
    ledger_status: Literal["verified", "mismatch", "unavailable"]
    ledger_head_hash: str | None


class IncidentReport(BaseModel):
    schema_version: Literal[1] = 1
    incident: IncidentSummary
    timeline: list[TimelineItem]
    integrity: ReportIntegrity


def record_capsule(db, incident, record_hash):
    """Point to the signed SOS already recorded in the ledger."""
    capsule = incident["capsule"]
    opening_flag = next(iter(capsule["red_flags"]), "")
    db.execute(
        """INSERT INTO response_incidents(
               id, category, opened_at, acknowledged_at, capsule_record_hash
           ) VALUES (?, ?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET capsule_record_hash=excluded.capsule_record_hash""",
        (
            capsule["patient_id"],
            CATEGORIES.get(opening_flag, "unknown"),
            capsule["timestamp"],
            incident.get("ack_at"),
            record_hash,
        ),
    )


def restore_active(db, incident):
    """Recover available facts from an incident opened before the archive."""
    if (
        not incident
        or db.execute(
            "SELECT 1 FROM response_incidents WHERE id=?",
            (incident["capsule"]["patient_id"],),
        ).fetchone()
    ):
        return

    signed_record = db.execute(
        """SELECT record_hash FROM readings
           WHERE kind='sos' AND payload_json=? ORDER BY id DESC LIMIT 1""",
        (canonical_json(incident["capsule"]),),
    ).fetchone()
    record_capsule(
        db, incident, signed_record["record_hash"] if signed_record else None
    )


def record_transition(db, incident, kind: EventKind, ts: float):
    # The column comes from the fixed transition map. COALESCE preserves the first event.
    column, _ = TRANSITIONS[kind]
    db.execute(
        f"UPDATE response_incidents SET {column}=COALESCE({column}, ?) WHERE id=?",
        (ts, incident["capsule"]["patient_id"]),
    )


def utc_timestamp(ts: float) -> str:
    return datetime.fromtimestamp(ts, tz=UTC).strftime("%Y-%m-%dT%H:%M:%SZ")


def summarize(row) -> IncidentSummary:
    closed_at = row["closed_at"]
    if closed_at is not None:
        status = "resolved"
    elif row["acknowledged_at"] is not None:
        status = "acknowledged"
    else:
        status = "open"
    return IncidentSummary(
        id=row["id"],
        status=status,
        opened_at=utc_timestamp(row["opened_at"]),
        closed_at=utc_timestamp(closed_at) if closed_at is not None else None,
        category=row["category"],
    )


def list_incidents(db) -> list[IncidentSummary]:
    return [
        summarize(row)
        for row in db.execute(
            "SELECT * FROM response_incidents ORDER BY opened_at DESC, id"
        )
    ]


def capsule_is_valid(row) -> bool:
    if not row["payload_json"] or not row["sig"]:
        return False
    try:
        capsule = json.loads(row["payload_json"])
        if isinstance(capsule, dict) and capsule.get("hmac_signature") == row["sig"]:
            return verify_capsule(capsule)[1]
    except (TypeError, ValueError):
        pass
    return False


def report_integrity(db, state, row) -> ReportIntegrity:
    capsule_valid = capsule_is_valid(row)
    try:
        check = verify(db, state)
    except SQLiteError:
        logger.exception("Could not verify incident report ledger")
        check = None
    if check is None or not check["head"]:
        return ReportIntegrity(
            capsule_signature_valid=capsule_valid,
            ledger_status="unavailable",
            ledger_head_hash=None,
        )
    return ReportIntegrity(
        capsule_signature_valid=capsule_valid,
        ledger_status="verified" if check["valid"] else "mismatch",
        ledger_head_hash=check["head"],
    )


def get_report(db, state, incident_id: str) -> IncidentReport | None:
    row = db.execute(
        """SELECT i.*, r.payload_json, r.sig FROM response_incidents i
           LEFT JOIN readings r ON r.record_hash=i.capsule_record_hash AND r.kind='sos'
           WHERE i.id=?""",
        (incident_id,),
    ).fetchone()
    if row is None:
        return None

    events = [(row["opened_at"], "opened", OPENING_LABELS[row["category"]])]
    for kind, (column, label) in TRANSITIONS.items():
        if row[column] is not None:
            events.append((row[column], kind, label))
    timeline = [
        TimelineItem(timestamp=utc_timestamp(ts), kind=kind, label=label)
        for ts, kind, label in sorted(events, key=lambda event: event[0])
    ]
    return IncidentReport(
        incident=summarize(row),
        timeline=timeline,
        integrity=report_integrity(db, state, row),
    )
