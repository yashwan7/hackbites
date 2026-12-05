import { useMemo, useState } from "react";
import {
  Ambulance, Crosshair, Droplet, Hospital, MapPin, Navigation, Phone,
  Radar as RadarIcon, ShieldAlert, Truck,
} from "lucide-react";
import { Badge, Card, Empty, Loading, Row, Seg, Source, Stat } from "../ui";
import { km, words } from "../format";
import { unitState } from "../map/CommandMap";

const TONE = {
  available: "#34d399",
  offered: "#fbbf24",
  assigned: "#38bdf8",
  busy: "#f59e0b",
  offline: "#64748b",
  hospital: "#60a5fa",
  blood: "#fb7185",
};
const LABEL = {
  available: "Available",
  offered: "Offer pending",
  assigned: "Assigned",
  busy: "Busy",
  offline: "Offline / stale GPS",
};

function bearing(a, b) {
  const r = Math.PI / 180;
  const y = Math.sin((b.lng - a.lng) * r) * Math.cos(b.lat * r);
  const x = Math.cos(a.lat * r) * Math.sin(b.lat * r) - Math.sin(a.lat * r) * Math.cos(b.lat * r) * Math.cos((b.lng - a.lng) * r);
  return (Math.atan2(y, x) / r + 360) % 360;
}
const compass = (d) => ["N", "NE", "E", "SE", "S", "SW", "W", "NW"][Math.round(d / 45) % 8];

export default function Radar({ res, st, act, busy }) {
  const [range, setRange] = useState(3);
  const [selKey, setSelKey] = useState(null);
  const [layers, setLayers] = useState({ ambulance: true, hospital: true, blood: false });
  const [listKind, setListKind] = useState("ambulance");

  const contacts = useMemo(() => {
    if (!res) return [];
    const anchor = res.anchor;
    const ambs = (res.ambulances || []).map((u) => ({
      ...u, kind: "ambulance", key: "ambulance:" + u.id, state: unitState(u), brg: bearing(anchor, u),
    }));
    const hosps = (res.hospitals || []).map((h) => ({
      ...h, kind: "hospital", key: "hospital:" + h.id, callsign: h.name.split(",")[0], state: "hospital", brg: bearing(anchor, h),
    }));
    const banks = (res.blood_banks || []).map((b) => ({
      ...b, kind: "blood", key: "blood:" + b.id, callsign: b.name.split(",")[0], state: "blood", brg: bearing(anchor, b),
    }));
    return [...ambs, ...hosps, ...banks].sort((a, b) => a.distance_km - b.distance_km);
  }, [res]);

  if (!res) return <Loading lines={6} />;

  const visible = contacts.filter((c) => layers[c.kind]);
  const ambs = contacts.filter((c) => c.kind === "ambulance");
  const listItems = contacts.filter((c) => c.kind === listKind);
  const R = 200;
  const pos = (u) => {
    const d = Math.min(u.distance_km, range) / range;
    const a = (u.brg - 90) * (Math.PI / 180);
    return [R + Math.cos(a) * d * (R - 14), R + Math.sin(a) * d * (R - 14)];
  };
  const s = contacts.find((c) => c.key === selKey);
  const sPos = s ? pos(s) : null;
  const inRange = visible.filter((u) => u.distance_km <= range);
  const count = (k) => ambs.filter((u) => u.state === k).length;
  const nearestReady = ambs.find((u) => u.state === "offered" || u.state === "available") || ambs[0];
  const hwGps = st?.gps;
  const toggleLayer = (k) => setLayers((prev) => ({ ...prev, [k]: !prev[k] }));

  return (
    <>
      <div className="cx-grid k4">
        <Stat icon={Ambulance} tone="teal" label="Available units" value={count("available")} unit={"/ " + ambs.length} note="Simulated fleet" />
        <Stat icon={Truck} tone="amber" label="Offers pending" value={count("offered")} note={res.incident ? "For open SOS" : "No open SOS"} />
        <Stat icon={Navigation} tone="blue" label="Nearest unit" value={ambs[0] ? km(ambs[0].distance_km) : "—"} note={ambs[0] ? ambs[0].callsign + " · ~" + ambs[0].eta_min_est + " min" : ""} />
        <Stat
          icon={Crosshair}
          tone={hwGps?.valid ? "teal" : "red"}
          label={res.anchor.kind === "incident" ? "Open SOS centre" : "Radar centre"}
          value={hwGps?.valid ? "ESP-B GPS" : res.anchor.kind === "incident" ? "Open SOS" : "Room A"}
          note={(hwGps?.valid && hwGps.lat != null ? hwGps.lat.toFixed(4) + ", " + hwGps.lng.toFixed(4) : res.anchor.lat.toFixed(4) + ", " + res.anchor.lng.toFixed(4))}
        />
      </div>

      <div className="cx-grid wide">
        <Card
          title="Multi-layer GPS radar"
          icon={RadarIcon}
          sub={inRange.length + " contacts within " + range + " km"}
          action={
            <div className="cx-split">
              <div className="cx-chips-wrap">
                {[["ambulance", "Units"], ["hospital", "ERs"], ["blood", "Blood"]].map(([k, lbl]) => (
                  <button key={k} className={"cx-chipbtn" + (layers[k] ? " on" : "")} onClick={() => toggleLayer(k)}>
                    {lbl}
                  </button>
                ))}
              </div>
              <Seg label="Range" value={range} onChange={setRange} options={[[0.5, "0.5 km"], [1, "1 km"], [3, "3 km"], [5, "5 km"]]} />
            </div>
          }
        >
          <div className="cx-radar">
            <svg viewBox="0 0 400 400" role="img" aria-label={"GPS radar within " + range + " km"}>
              <defs>
                <radialGradient id="rg" cx="50%" cy="50%" r="50%">
                  <stop offset="0" stopColor="rgba(45,212,191,.10)" />
                  <stop offset="1" stopColor="rgba(45,212,191,0)" />
                </radialGradient>
                <linearGradient id="sweep" x1="0" x2="1">
                  <stop offset="0" stopColor="rgba(45,212,191,0)" />
                  <stop offset="1" stopColor="rgba(45,212,191,.28)" />
                </linearGradient>
              </defs>
              <circle cx={R} cy={R} r={R - 2} fill="url(#rg)" stroke="rgba(148,170,196,.18)" />
              {[0.25, 0.5, 0.75].map((f) => (
                <circle key={f} cx={R} cy={R} r={(R - 14) * f} fill="none" stroke="rgba(148,170,196,.12)" strokeDasharray="3 5" />
              ))}
              {[0, 45, 90, 135].map((a) => {
                const t = (a * Math.PI) / 180;
                return <line key={a} x1={R - Math.cos(t) * (R - 4)} y1={R - Math.sin(t) * (R - 4)} x2={R + Math.cos(t) * (R - 4)} y2={R + Math.sin(t) * (R - 4)} stroke="rgba(148,170,196,.08)" />;
              })}
              {["N", "E", "S", "W"].map((l, i) => {
                const t = ((i * 90 - 90) * Math.PI) / 180;
                return <text key={l} x={R + Math.cos(t) * (R - 14)} y={R + Math.sin(t) * (R - 14) + 4} textAnchor="middle" className="lbl">{l}</text>;
              })}
              {[0.25, 0.5, 0.75, 1].map((f) => (
                <text key={f} x={R + 4} y={R - (R - 14) * f + 12} className="lbl small">{+(range * f).toFixed(2)} km</text>
              ))}
              <g className="sweep">
                <path d={`M${R} ${R} L${R} 14 A${R - 14} ${R - 14} 0 0 1 ${R + (R - 14) * Math.sin(Math.PI / 5)} ${R - (R - 14) * Math.cos(Math.PI / 5)} Z`} fill="url(#sweep)" />
              </g>

              {sPos && (
                <line
                  x1={R}
                  y1={R}
                  x2={sPos[0]}
                  y2={sPos[1]}
                  stroke={TONE[s.state]}
                  strokeWidth="1.5"
                  strokeDasharray="4 4"
                  opacity="0.75"
                />
              )}

              {res.incident && (
                <circle cx={R} cy={R} r="14" fill="none" stroke="rgba(239,68,68,.55)" strokeWidth="1.5" />
              )}
              <circle cx={R} cy={R} r="7" pointerEvents="none" fill={res.incident ? "#ef4444" : "#2dd4bf"} stroke="#fff" strokeWidth="2" />

              {visible.map((u) => {
                const [x, y] = pos(u);
                const out = u.distance_km > range;
                const isSel = u.key === selKey;
                const fill = TONE[u.state];
                return (
                  <g key={u.key} onClick={() => setSelKey(u.key)} style={{ cursor: "pointer", opacity: out ? 0.35 : 1 }}>
                    <circle cx={x} cy={y} r="15" fill="transparent" />
                    {u.kind === "hospital" ? (
                      <rect x={x - (isSel ? 7 : 5)} y={y - (isSel ? 7 : 5)} width={isSel ? 14 : 10} height={isSel ? 14 : 10} rx="2" fill={fill} stroke="#060a11" strokeWidth="2" />
                    ) : u.kind === "blood" ? (
                      <polygon points={`${x},${y - 7} ${x + 7},${y} ${x},${y + 7} ${x - 7},${y}`} fill={fill} stroke="#060a11" strokeWidth="2" />
                    ) : (
                      <circle cx={x} cy={y} r={isSel ? 9 : 6} fill={fill} stroke="#060a11" strokeWidth="2" />
                    )}
                    {isSel && <circle cx={x} cy={y} r="15" fill="none" stroke={fill} opacity=".65" />}
                    <title>{u.callsign + " · " + km(u.distance_km) + " · " + Math.round(u.brg) + "° " + compass(u.brg)}</title>
                  </g>
                );
              })}
            </svg>
          </div>
          <div className="cx-legend" style={{ justifyContent: "center", marginTop: 6 }}>
            {Object.entries(LABEL).map(([k, v]) => (
              <span key={k}><i style={{ background: TONE[k], height: 8, width: 8, borderRadius: 4 }} />{v}</span>
            ))}
            <span><i style={{ background: TONE.hospital, height: 8, width: 8, borderRadius: 2 }} />Hospital ER</span>
            <span><i style={{ background: TONE.blood, height: 8, width: 8, borderRadius: 1, transform: "rotate(45deg)" }} />Blood bank</span>
          </div>
          <div className="cx-split" style={{ justifyContent: "center", marginTop: 10 }}>
            {nearestReady && (
              <button className="btn-sm" onClick={() => setSelKey(nearestReady.key)}>
                <Crosshair />Lock nearest unit ({nearestReady.callsign})
              </button>
            )}
            <span className="cx-faint">Out-of-range contacts sit dimmed on the outer ring.</span>
          </div>
        </Card>

        <Card
          title={s ? s.callsign : "Contacts by distance"}
          icon={s?.kind === "hospital" ? Hospital : s?.kind === "blood" ? Droplet : Ambulance}
          action={
            s ? (
              <button className="btn-sm" onClick={() => setSelKey(null)}>All contacts</button>
            ) : (
              <Seg label="Kind" value={listKind} onChange={setListKind} options={[["ambulance", "Units"], ["hospital", "Hospitals"], ["blood", "Blood"]]} />
            )
          }
          flush={!s}
        >
          {s ? (
            <>
              <div className="cx-split">
                {s.kind === "ambulance" ? (
                  <>
                    <Badge tone={{ available: "ok", offered: "warn", assigned: "info", busy: "warn", offline: "muted" }[s.state]}>{LABEL[s.state]}</Badge>
                    <Badge tone="demo">Simulated fleet</Badge>
                  </>
                ) : (
                  <>
                    <Badge tone="info">{s.kind === "hospital" ? (s.emergency ? "Emergency ER" : "Hospital") : "Blood bank"}</Badge>
                    <Source kind={s.source} />
                  </>
                )}
              </div>
              <div className="cx-rows" style={{ marginTop: 8 }}>
                <Row label="Bearing">{Math.round(s.brg)}° {compass(s.brg)}</Row>
                <Row label="Distance">{km(s.distance_km)}</Row>
                <Row label="Est. arrival">~{s.eta_min_est} min</Row>
                {s.kind === "ambulance" && (
                  <>
                    <Row label="Type">{s.vehicle_type}</Row>
                    <Row label="Crew">{s.crew || "—"}</Row>
                    <Row label="Fleet status">{words(s.status)}</Row>
                    <Row label="GPS age">{s.stale_gps ? "Stale" : s.gps_age_s != null ? s.gps_age_s + " s" : "—"}</Row>
                  </>
                )}
                {s.address && <Row label="Address">{s.address}</Row>}
              </div>
              {s.equipment?.length > 0 && (
                <div className="cx-chips-wrap" style={{ marginTop: 8 }}>
                  {s.equipment.map((eq) => <span key={eq} className="cx-tag">{eq}</span>)}
                </div>
              )}
              {s.capabilities?.length > 0 && (
                <div className="cx-chips-wrap" style={{ marginTop: 8 }}>
                  {s.capabilities.map((cap) => <span key={cap} className="cx-tag">{cap}</span>)}
                </div>
              )}
              <div className="cx-split" style={{ marginTop: 12 }}>
                <a className="btn btn-sm" href={"https://www.google.com/maps/dir/?api=1&origin=" + res.anchor.lat + "," + res.anchor.lng + "&destination=" + s.lat + "," + s.lng} target="_blank" rel="noreferrer">
                  <MapPin />Directions
                </a>
                {s.phone && (
                  <a className="btn btn-sm" href={"tel:" + s.phone.replace(/[^+\d]/g, "")}><Phone />{s.phone}</a>
                )}
                {s.kind === "ambulance" && s.offer && (
                  <button className="btn-primary btn-sm" disabled={busy} onClick={() => act("response/assign", { ambulance_id: s.id }, s.callsign + " assigned")}>
                    <Truck />Assign to open SOS
                  </button>
                )}
              </div>
            </>
          ) : listItems.length ? (
            <div className="cx-reslist" style={{ maxHeight: 520 }}>
              {listItems.map((u) => (
                <button key={u.key} className="cx-res" onClick={() => setSelKey(u.key)}>
                  <span className="ico" style={{ "--c": TONE[u.state] }}>
                    {u.kind === "hospital" ? <Hospital /> : u.kind === "blood" ? <Droplet /> : <Ambulance />}
                  </span>
                  <span className="txt">
                    <b>{u.callsign}</b>
                    <small>{km(u.distance_km)} · {Math.round(u.brg)}° {compass(u.brg)} · ~{u.eta_min_est} min</small>
                  </span>
                  <span className="av">
                    {u.kind === "ambulance" ? (
                      <Badge tone={{ available: "ok", offered: "warn", assigned: "info", busy: "warn", offline: "muted" }[u.state]}>{LABEL[u.state]}</Badge>
                    ) : u.nearest_emergency ? (
                      <Badge tone="info" icon={ShieldAlert}>Nearest ER</Badge>
                    ) : (
                      <Badge tone="muted">{u.distance_km.toFixed(1)} km</Badge>
                    )}
                  </span>
                </button>
              ))}
            </div>
          ) : (
            <Empty icon={Ambulance} title="No contacts" />
          )}
        </Card>
      </div>
    </>
  );
}
