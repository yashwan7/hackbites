"""City resource directory for the City Command map.

Every value carries its provenance so the dashboard never presents demonstration
data as live availability:

- ``directory``: names, addresses, phones and coordinates from the bundled demo
  directory. They are not verified against the real facilities.
- ``demo``: availability generated for the isolated simulation only.
- ``reported``: availability posted to this gateway through the stock API.
- ``none``: no feed is connected, so availability is unknown.
"""

import math
import time

from backend.merge_engine.blood_bank_engine import get_blood_bank_state

from . import incidents
from .database import append, rows

CATEGORIES = {
    "general": "General pharmacy",
    "emergency": "Emergency medicines",
    "oxygen": "Oxygen supplies",
    "first_aid": "First-aid supplies",
    "burn_care": "Burn-care supplies",
}

# Bundled demonstration directory (moved from the dashboard fixtures). Phone numbers,
# hours and capability lists are unverified listings for the Koramangala demo area.
PHARMACIES = [
    {
        "id": "SHOP-MEDPLUS-80FT",
        "name": "MedPlus Pharmacy, 80 Feet Road",
        "address": "80 Feet Road, 4th Block, Koramangala, Bengaluru 560034",
        "lat": 12.92767, "lng": 77.52582, "phone": "+91 80 2553 4101",
        "hours": "Listed as 24 hours", "listed_24x7": True,
        "capabilities": ["Emergency resuscitation kits", "Tranexamic acid injection", "Normal saline IV", "Antibiotics"],
    },
    {
        "id": "SHOP-APOLLO-SONY",
        "name": "Apollo Pharmacy, 100 Feet Road",
        "address": "100 Feet Road, near Sony World Signal, Koramangala 4th Block, Bengaluru 560034",
        "lat": 12.92807, "lng": 77.52832, "phone": "+91 80 2553 5522",
        "hours": "Listed as 24 hours", "listed_24x7": True,
        "capabilities": ["Epinephrine", "Naloxone", "Cardiac emergency drugs"],
    },
    {
        "id": "SHOP-WELLNESS-KORA",
        "name": "Wellness Forever Chemist, Koramangala",
        "address": "80 Feet Road, near Maharaja Signal, Koramangala 4th Block, Bengaluru 560034",
        "lat": 12.92687, "lng": 77.52532, "phone": "+91 80 4322 8800",
        "hours": "Listed as 24 hours", "listed_24x7": True,
        "capabilities": ["Cold-chain storage", "Atropine", "IV infusion sets", "First aid"],
    },
    {
        "id": "SHOP-STJOHNS-DISP",
        "name": "St. John's Hospital Casualty Pharmacy",
        "address": "St. John's Hospital campus, Sarjapur Road, Koramangala, Bengaluru 560034",
        "lat": 12.92357, "lng": 77.52282, "phone": "+91 80 2206 5000",
        "hours": "Listed as 24 hours", "listed_24x7": True,
        "capabilities": ["Trauma packs", "Critical-care vials", "Medical oxygen"],
    },
    {
        "id": "SHOP-SANJIVANI-5TH",
        "name": "Sanjivani Medical & General Stores",
        "address": "KHB Colony, 5th Block, Koramangala, Bengaluru 560095",
        "lat": 12.92607, "lng": 77.52032, "phone": "+91 80 2553 1144",
        "hours": "Listed 07:30–23:30", "listed_24x7": False,
        "capabilities": ["General first aid", "Splints and bandages", "Burn dressings"],
    },
    {
        "id": "SHOP-JAN-AUSHADHI-6TH",
        "name": "Jan Aushadhi Kendra, Koramangala 6th Block",
        "address": "6th Block, near BDA Complex, Koramangala, Bengaluru 560095",
        "lat": 12.92957, "lng": 77.52332, "phone": "+91 80 2553 3399",
        "hours": "Listed 08:00–21:00", "listed_24x7": False,
        "capabilities": ["Generic medicines", "Essential medicines"],
    },
]

_KEYWORDS = {
    "emergency": ("resus", "tranexamic", "epinephrine", "naloxone", "cardiac", "atropine", "critical", "trauma", "iv "),
    "oxygen": ("oxygen",),
    "first_aid": ("first aid", "splint", "bandage", "trauma pack"),
    "burn_care": ("burn",),
}


def listed_categories(capabilities):
    """Categories implied by the directory's capability listing (not stock)."""
    text = " ".join(capabilities).lower() + " "
    found = ["general"]
    for cat, words in _KEYWORDS.items():
        if any(w in text for w in words):
            found.append(cat)
    return found


# Simulation-only stock: deterministic, labelled demo inventory for the drill database.
DEMO_STOCK = {
    "SHOP-MEDPLUS-80FT": [("Tranexamic acid 1 g/10 mL", "emergency", 12, "ampoules"), ("Normal saline 0.9% 500 mL", "emergency", 40, "bags"), ("Sterile gauze pack", "first_aid", 60, "packs"), ("Paracetamol 500 mg", "general", 300, "tablets")],
    "SHOP-APOLLO-SONY": [("Epinephrine 1 mg/mL", "emergency", 8, "ampoules"), ("Naloxone 0.4 mg/mL", "emergency", 3, "ampoules"), ("Portable oxygen can", "oxygen", 0, "cans"), ("Salbutamol inhaler", "general", 14, "inhalers")],
    "SHOP-WELLNESS-KORA": [("Atropine 0.6 mg/mL", "emergency", 10, "ampoules"), ("Crepe bandage 10 cm", "first_aid", 35, "rolls"), ("Silver sulfadiazine 1% cream", "burn_care", 6, "tubes")],
    "SHOP-STJOHNS-DISP": [("Medical oxygen cylinder (B-type)", "oxygen", 4, "cylinders"), ("Trauma dressing", "first_aid", 25, "packs"), ("Hydrogel burn dressing", "burn_care", 9, "dressings"), ("Normal saline 0.9% 500 mL", "emergency", 80, "bags")],
    "SHOP-SANJIVANI-5TH": [("Burn relief gel", "burn_care", 2, "tubes"), ("Arm sling", "first_aid", 12, "slings"), ("ORS sachet", "general", 90, "sachets")],
    "SHOP-JAN-AUSHADHI-6TH": [("Paracetamol 500 mg", "general", 500, "tablets"), ("Cetirizine 10 mg", "general", 200, "tablets")],
}
LOW_STOCK = 5
CITY_SPEED_KMH = 25.0


def km(lat1, lng1, lat2, lng2):
    r = 6371.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp, dl = p2 - p1, math.radians(lng2 - lng1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * r * math.asin(math.sqrt(a))


def _travel(anchor, lat, lng):
    d = km(anchor["lat"], anchor["lng"], lat, lng)
    return round(d, 3), max(1, round(d / CITY_SPEED_KMH * 60))


def seed_demo_stock(db):
    if db.execute("SELECT 1 FROM pharmacy_stock WHERE source='demo' LIMIT 1").fetchone():
        return
    now = time.time()
    db.executemany(
        "INSERT OR IGNORE INTO pharmacy_stock VALUES(?,?,?,?,?,'demo',?)",
        [(pid, item, cat, qty, unit, now) for pid, items in DEMO_STOCK.items() for item, cat, qty, unit in items],
    )


def report_stock(db, pharmacy_id, items):
    if pharmacy_id not in {p["id"] for p in PHARMACIES}:
        return None
    now = time.time()
    for it in items:
        db.execute(
            "INSERT OR REPLACE INTO pharmacy_stock VALUES(?,?,?,?,?,'reported',?)",
            (pharmacy_id, it["item"], it["category"], it["quantity"], it["unit"], now),
        )
    append(db, "pharmacy_stock_reported", {"pharmacy_id": pharmacy_id, "items": items})
    return now


def _stock_status(items):
    if not items:
        return "unknown"
    if any(i["quantity"] > LOW_STOCK for i in items):
        return "available"
    if any(i["quantity"] > 0 for i in items):
        return "limited"
    return "unavailable"


def anchor_of(state):
    inc = state.get("incident")
    if inc:
        gps = inc["capsule"]["gps"]
        return {"lat": gps["lat"], "lng": gps["lng"], "label": "Open SOS location", "kind": "incident"}
    from .breathenet_engine import ANCHOR

    loc = state.get("location") or ANCHOR
    return {"lat": loc["lat"], "lng": loc["lng"], "label": "Room A · BreatheNet building", "kind": "building"}


BLOOD_GROUPS = ["O-", "O+", "A-", "A+", "B-", "B+", "AB-", "AB+"]
# Red-cell donor compatibility (recipient -> acceptable donor groups).
RBC_COMPATIBLE = {
    "O-": ["O-"],
    "O+": ["O-", "O+"],
    "A-": ["O-", "A-"],
    "A+": ["O-", "O+", "A-", "A+"],
    "B-": ["O-", "B-"],
    "B+": ["O-", "O+", "B-", "B+"],
    "AB-": ["O-", "A-", "B-", "AB-"],
    "AB+": BLOOD_GROUPS,
}


def directory(db, state, demo):
    anchor = anchor_of(state)
    incident = state.get("incident")
    dispatch = incidents.coordinator(demo).get_state()
    incident_id = incident["capsule"]["patient_id"] if incident else None
    offers_live = bool(incident and dispatch["active_emergency"].get("patient_id") == incident_id)

    hospitals = []
    for h in dispatch["hospitals"]:
        d, eta = _travel(anchor, h["lat"], h["lng"])
        hospitals.append({
            "id": h["hospital_id"], "kind": "hospital", "name": h["name"], "address": h["address"],
            "lat": h["lat"], "lng": h["lng"], "phone": h.get("phone"),
            "capabilities": h.get("capabilities", []), "distance_km": d, "eta_min_est": eta,
            "capacity": {
                "total_beds": h.get("total_beds") if demo else None,
                "icu_available": h.get("icu_available") if demo else None,
                "source": "demo" if demo else "none",
            },
            "emergency": any("emergency" in c.lower() or "casualty" in c.lower() or "trauma" in c.lower() for c in h.get("capabilities", [])),
            "source": "directory",
        })

    if demo:
        seed_demo_stock(db)
    stock = {}
    for r in rows(db, "SELECT * FROM pharmacy_stock ORDER BY pharmacy_id,category,item"):
        stock.setdefault(r["pharmacy_id"], []).append(
            {k: r[k] for k in ("item", "category", "quantity", "unit", "source", "reported_at")}
        )
    pharmacies = []
    for p in PHARMACIES:
        d, eta = _travel(anchor, p["lat"], p["lng"])
        items = stock.get(p["id"], [])
        if not demo:
            items = [i for i in items if i["source"] == "reported"]
        sources = {i["source"] for i in items}
        pharmacies.append({
            **{k: p[k] for k in ("id", "name", "address", "lat", "lng", "phone", "hours", "listed_24x7", "capabilities")},
            "kind": "pharmacy", "distance_km": d, "eta_min_est": eta,
            "categories": sorted(set(listed_categories(p["capabilities"])) | {i["category"] for i in items}, key=list(CATEGORIES).index),
            "stock": items,
            "stock_status": _stock_status(items),
            "stock_source": ("reported" if "reported" in sources else "demo") if items else "none",
            "stock_updated_at": max((i["reported_at"] for i in items), default=None),
            "source": "directory",
        })

    blood = get_blood_bank_state()
    blood = blood.model_dump() if hasattr(blood, "model_dump") else blood
    banks = []
    for b in blood["facilities"]:
        d, eta = _travel(anchor, b["lat"], b["lng"])
        counts = None
        if demo:
            counts = {g: 0 for g in BLOOD_GROUPS}
            for u in blood["inventory"]:
                if u["bank_id"] == b["bank_id"] and u["status"] == "AVAILABLE_RELEASED" and u["blood_group_display"] in counts:
                    counts[u["blood_group_display"]] += 1
        banks.append({
            "id": b["bank_id"], "kind": "blood", "name": b["name"], "address": b["address"],
            "lat": b["lat"], "lng": b["lng"], "phone": b.get("contact_phone"),
            "distance_km": d, "eta_min_est": eta,
            "transport_available": b.get("transport_available") if demo else None,
            "listed_units_total": b.get("available_units_count") if demo else None,
            "inventory_by_group": counts,
            "inventory_source": "demo" if demo else "none",
            "source": "directory",
        })

    assigned = state.get("assigned")
    ambulances = []
    for a in dispatch["ambulances"]:
        d, eta = _travel(anchor, a["lat"], a["lng"])
        status = a["status"]
        offer = None
        if offers_live:
            offer = next((o for o in dispatch["active_offers"] if o["ambulance_id"] == a["ambulance_id"] and o["status"] == "OFFERED"), None)
        elif status == "OFFERED":
            status = "AVAILABLE"  # offer belonged to no open TRIARCH incident
        ambulances.append({
            "id": a["ambulance_id"], "kind": "ambulance", "name": a["callsign"], "callsign": a["callsign"],
            "vehicle_type": a["vehicle_type"], "lat": a["lat"], "lng": a["lng"],
            "status": status, "assigned": bool(incident and assigned == a["ambulance_id"]),
            "offer": {"expires_at": offer["expires_at"]} if offer else None,
            "crew": a.get("crew"), "equipment": a.get("equipment", []), "stale_gps": a.get("stale_gps", False),
            "gps_age_s": a.get("last_gps_update_secs_ago"),
            "distance_km": d, "eta_min_est": eta, "source": "demo_fleet",
        })

    for group in (hospitals, pharmacies, banks, ambulances):
        group.sort(key=lambda x: x["distance_km"])
    # Nearest emergency-capable hospital by straight-line distance (a rule, not a clinical decision).
    nearest = next((h for h in hospitals if h["emergency"]), None)
    for h in hospitals:
        h["nearest_emergency"] = h is nearest

    return {
        "schema_version": 1,
        "mode": "demo" if demo else "live",
        "generated_at": time.time(),
        "anchor": anchor,
        "incident": {
            "id": incident_id, "lat": anchor["lat"], "lng": anchor["lng"],
            "flags": list(incident["capsule"].get("red_flags", [])),
            "title": incident["capsule"].get("patient_name"),
            "blood_group": incident.get("blood_group"),
            "acknowledged": bool(incident.get("ack_at")),
        } if incident else None,
        "categories": CATEGORIES,
        "blood_groups": BLOOD_GROUPS,
        "rbc_compatible": RBC_COMPATIBLE,
        "hospitals": hospitals,
        "pharmacies": pharmacies,
        "blood_banks": banks,
        "ambulances": ambulances,
        "blood_requests": [
            {k: r.get(k) for k in ("request_id", "patient_blood_group", "component_type", "units_requested", "target_blood_bank_name", "status")}
            for r in blood["requests"][:8]
        ] if demo else [],
        "provenance": {
            "directory": "Bundled demo directory. Names, phones and hours are unverified listings.",
            "hospital_capacity": "Simulation values" if demo else "No capacity feed connected",
            "pharmacy_stock": "Simulation stock plus any reported stock" if demo else "Only stock reported to this gateway",
            "blood_inventory": "Simulation inventory" if demo else "No blood bank feed connected",
            "ambulances": "Simulated fleet positions. No vehicle-location feed is connected.",
            "routes": "Straight-line paths with an estimated city ETA at 25 km/h, not road routing.",
        },
    }
