import { useEffect, useState } from "react";
import {
  AlertTriangle, Building2, Droplet, PackageCheck, Search, ShieldAlert,
  Snowflake, Truck, Users,
} from "lucide-react";
import { Badge, Card, Empty, Loading, Row, Seg, Stat } from "../ui";
import { km, words } from "../format";
import { demo } from "../api";
import { usePoll } from "./usePoll";
import { useCare } from "./Patients";

const GROUPS = ["O-", "O+", "A-", "A+", "B-", "B+", "AB-", "AB+"];
const STATUS_TONE = {
  SUBMITTED: "warn", ACCEPTED_RESERVED: "info", DISPATCHED: "info",
  IN_TRANSIT: "info", DELIVERED: "ok", RECEIVED: "ok", COMPLETED: "ok",
};

export default function BloodNetwork({ ov, res, act, busy, focus, clearFocus }) {
  const { data } = usePoll("blood/network", 6000, ov.ledger.count);
  const { data: careData } = useCare(ov);
  const [group, setGroup] = useState(res?.incident?.blood_group || "O-");
  const [subTab, setSubTab] = useState("matrix");
  const [unitFilter, setUnitFilter] = useState("all");
  const [uq, setUq] = useState("");
  const [reqBank, setReqBank] = useState("");
  const [reqComp, setReqComp] = useState("PRBC");
  const [reqUnits, setReqUnits] = useState(2);

  useEffect(() => {
    if (focus?.group && GROUPS.includes(focus.group)) {
      setGroup(focus.group);
      clearFocus?.();
    }
  }, [focus?.group, clearFocus]);

  if (!data) return <Loading lines={6} />;

  const compat = res?.rbc_compatible?.[group] || [group];
  const k = data.kpis || {};
  const live = data.source === "none";
  const casualtiesWithGroup = (careData?.items || []).filter((c) => c.blood_group);

  const excursions = data.units.filter((u) => u.storage_excursion_detected);
  const bankIdDefault = reqBank || data.facilities.find((f) => {
    const inv = f.inventory_by_group;
    return inv && compat.some((g) => (inv[g] || 0) > 0);
  })?.id || data.facilities[0]?.id || "";

  const uql = uq.trim().toLowerCase();
  const filteredUnits = data.units.filter((u) => {
    if (unitFilter === "available" && u.status !== "AVAILABLE_RELEASED") return false;
    if (unitFilter === "compat" && !(u.status === "AVAILABLE_RELEASED" && compat.includes(u.blood_group_display))) return false;
    if (unitFilter === "expiring" && !(u.status === "AVAILABLE_RELEASED" && u.days_until_expiry <= 7)) return false;
    if (unitFilter === "excursion" && !(u.storage_excursion_detected || u.status === "QUARANTINED")) return false;
    if (!uql) return true;
    return [u.unit_id, u.bank_name, u.blood_group_display, u.component_type].join(" ").toLowerCase().includes(uql);
  });

  return (
    <>
      {live && (
        <div className="cx-banner warn">
          <AlertTriangle />
          <span className="grow">{data.note} The directory below lists unverified contacts only.</span>
        </div>
      )}

      {excursions.length > 0 && (
        <div className="cx-alertbox warn">
          <ShieldAlert />
          <span className="grow">
            <b>{excursions.length} cold-chain excursion{excursions.length > 1 ? "s" : ""} flagged</b> in storage inventory. Review in FEFO Units &amp; Quarantine before crossmatch.
          </span>
          <button className="btn-sm" onClick={() => { setSubTab("fefo"); setUnitFilter("excursion"); }}>Inspect excursions</button>
        </div>
      )}

      <div className="cx-grid k4">
        <Stat icon={Droplet} tone="pink" label="Units available" value={live ? "—" : k.available} unit={live ? "" : "/ " + k.units_listed} note={live ? "No inventory feed" : "Released, screened (simulation)"} />
        <Stat icon={Droplet} tone="red" label="O− available" value={live ? "—" : k.o_negative_available} note="Universal red-cell donor" />
        <Stat icon={Snowflake} tone="amber" label="Expiring ≤ 7 days" value={live ? "—" : k.expiring_within_7_days} note={live ? "" : (k.storage_excursions || 0) + " cold-chain alerts"} />
        <Stat icon={Truck} tone="blue" label="Transfers in transit" value={live ? "—" : k.transfers_in_transit} note={live ? "" : (k.quarantined_or_held || 0) + " units quarantined/held"} />
      </div>

      <div className="cx-split">
        <Seg
          label="Blood network section"
          value={subTab}
          onChange={setSubTab}
          options={[
            ["matrix", "Matrix & Request"],
            ["fefo", "FEFO Inventory (" + data.units.length + ")"],
            ["requests", "Requests & Audit (" + data.requests.length + ")"],
          ]}
        />
        <span className="grow" />
        {casualtiesWithGroup.length > 0 && (
          <div className="cx-chips-wrap">
            <span className="cx-faint" style={{ alignSelf: "center", display: "inline-flex", gap: 4, alignItems: "center" }}><Users size={12} />Casualty match:</span>
            {casualtiesWithGroup.slice(0, 4).map((c) => (
              <button key={c.id || c.incident_id} className={"cx-chipbtn" + (group === c.blood_group ? " on" : "")} onClick={() => setGroup(c.blood_group)}>
                {c.label.split("·")[0].trim()} · {c.blood_group}
              </button>
            ))}
          </div>
        )}
      </div>

      {subTab === "matrix" && (
        <>
          <Card
            title="Red-cell compatibility matrix"
            icon={Droplet}
            sub={"donor groups compatible with recipient " + group + ": " + compat.join(", ")}
            action={
              <div className="cx-groups" style={{ width: 340 }} role="group" aria-label="Recipient blood group">
                {GROUPS.map((g) => (
                  <button key={g} aria-pressed={g === group} onClick={() => setGroup(g)}>{g}</button>
                ))}
              </div>
            }
            flush
          >
            <div className="cx-scroll">
              <table className="cx-table">
                <thead>
                  <tr>
                    <th>Blood bank</th>
                    <th className="r">Distance</th>
                    {GROUPS.map((g) => (
                      <th key={g} className={"r" + (g === group ? " hl" : compat.includes(g) ? " cp" : "")}>{g}</th>
                    ))}
                    <th className="r">Compatible for {group}</th>
                  </tr>
                </thead>
                <tbody>
                  {data.facilities.map((f) => {
                    const inv = f.inventory_by_group;
                    const total = inv ? compat.reduce((s, g) => s + (inv[g] || 0), 0) : null;
                    return (
                      <tr key={f.id}>
                        <td>
                          <b style={{ fontWeight: 500 }}>{f.name}</b>
                          <div className="cx-faint">{f.phone || "—"}</div>
                        </td>
                        <td className="r tnum">{km(f.distance_km)}</td>
                        {GROUPS.map((g) => (
                          <td key={g} className={"r tnum" + (g === group ? " hl" : compat.includes(g) ? " cp" : "")}>{inv ? inv[g] || <span className="cx-faint">0</span> : "—"}</td>
                        ))}
                        <td className="r">{total == null ? <Badge tone="muted">Not reported</Badge> : total ? <Badge tone="ok">{total} units</Badge> : <Badge tone="bad">None</Badge>}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </Card>

          <div className="cx-grid k2">
            <Card title="Raise emergency blood request" icon={Droplet} action={<Badge tone={demo ? "demo" : "muted"}>{demo ? "Simulation" : "Unavailable"}</Badge>}>
              {demo ? (
                <form
                  className="cx-form"
                  onSubmit={async (e) => {
                    e.preventDefault();
                    if (await act("resources/blood/request", { bank_id: bankIdDefault, blood_group: group, component: reqComp, units: +reqUnits }, "Blood request submitted (simulation)")) {
                      setSubTab("requests");
                    }
                  }}
                >
                  <label style={{ gridColumn: "1 / -1" }}>
                    Target blood bank
                    <select value={bankIdDefault} onChange={(e) => setReqBank(e.target.value)}>
                      {data.facilities.map((f) => (
                        <option key={f.id} value={f.id}>{f.name} · {km(f.distance_km)}</option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Recipient group
                    <select value={group} onChange={(e) => setGroup(e.target.value)}>
                      {GROUPS.map((g) => <option key={g}>{g}</option>)}
                    </select>
                  </label>
                  <label>
                    Component
                    <select value={reqComp} onChange={(e) => setReqComp(e.target.value)}>
                      <option value="PRBC">Packed red cells (PRBC)</option>
                      <option value="WHOLE_BLOOD">Whole blood</option>
                      <option value="FFP">Plasma (FFP)</option>
                      <option value="PLATELETS">Platelets</option>
                    </select>
                  </label>
                  <label>
                    Units (1–6)
                    <input type="number" min="1" max="6" value={reqUnits} onChange={(e) => setReqUnits(e.target.value)} />
                  </label>
                  <button className="btn-primary" disabled={busy || !bankIdDefault}>
                    <Droplet />Submit simulation blood request
                  </button>
                </form>
              ) : (
                <p className="cx-help">Live requests require a connected regional blood bank feed. Contact a listed facility directly by phone below.</p>
              )}
            </Card>

            <Card title="Facilities directory" icon={Building2}>
              <div className="cx-rows">
                {data.facilities.map((f) => (
                  <Row key={f.id} label={f.name}>{km(f.distance_km)} · ~{f.eta_min_est} min{f.transport_available ? " · transport listed" : ""}</Row>
                ))}
              </div>
            </Card>
          </div>
        </>
      )}

      {subTab === "fefo" && (
        <Card
          title="Unit tracking · first-expired, first-out (FEFO)"
          icon={Snowflake}
          action={
            <div className="cx-search" style={{ width: 220 }}>
              <Search />
              <input type="search" placeholder="Unit, bank or component" value={uq} onChange={(e) => setUq(e.target.value)} aria-label="Search units" />
            </div>
          }
          flush
        >
          <div className="cx-chips-wrap" style={{ padding: "4px 16px 10px" }}>
            {[
              ["all", "All (" + data.units.length + ")"],
              ["available", "Available"],
              ["compat", "Match " + group],
              ["expiring", "Expiring ≤ 7d"],
              ["excursion", "Excursion / Quarantined"],
            ].map(([k0, lbl]) => (
              <button key={k0} className={"cx-chipbtn" + (unitFilter === k0 ? " on" : "")} onClick={() => setUnitFilter(k0)}>{lbl}</button>
            ))}
          </div>

          {filteredUnits.length ? (
            <div className="cx-scroll" style={{ maxHeight: 500 }}>
              <table className="cx-table">
                <thead>
                  <tr>
                    <th>Unit</th>
                    <th>Group</th>
                    <th>Component</th>
                    <th>Bank</th>
                    <th className="r">Vol</th>
                    <th className="r">Expires</th>
                    <th className="r">Temp</th>
                    <th>Status</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {filteredUnits.map((u) => (
                    <tr key={u.unit_id}>
                      <td className="mono">{u.unit_id}</td>
                      <td><b>{u.blood_group_display}</b></td>
                      <td>{u.component_type}</td>
                      <td className="cx-muted">{u.bank_name}</td>
                      <td className="r tnum">{u.volume_ml ? u.volume_ml + " mL" : "—"}</td>
                      <td className="r tnum">{u.days_until_expiry <= 7 ? <Badge tone="warn">{u.days_until_expiry} d</Badge> : u.days_until_expiry + " d"}</td>
                      <td className="r tnum">{u.storage_excursion_detected ? <Badge tone="bad">{u.storage_temp_current} °C</Badge> : u.storage_temp_current + " °C"}</td>
                      <td><Badge tone={u.status === "AVAILABLE_RELEASED" ? "ok" : u.status === "QUARANTINED" ? "bad" : "muted"}>{words(u.status)}</Badge></td>
                      <td className="r">
                        {demo && u.status === "AVAILABLE_RELEASED" && (
                          <button
                            className="btn-sm"
                            disabled={busy}
                            onClick={() => act("blood/action", { action: "QUARANTINE_UNIT", unit_id: u.unit_id, reason: "Storage / cold-chain audit hold" }, u.unit_id + " quarantined")}
                          >
                            Quarantine
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <Empty icon={Snowflake} title="No matching blood units">{live ? "Connect a blood bank inventory feed to track individual units." : "Try clearing filters."}</Empty>
          )}
        </Card>
      )}

      {subTab === "requests" && (
        <div className="cx-grid wide">
          <Card title="Requests & cold-chain transfers" icon={PackageCheck} action={<Badge tone={demo ? "demo" : "muted"}>{demo ? "Simulation" : "Not connected"}</Badge>}>
            {data.requests.length ? (
              <div className="cx-rows">
                {data.requests.map((r) => (
                  <div key={r.request_id} className="cx-req">
                    <div className="grow">
                      <b>{r.request_id}</b> · {r.patient_blood_group} {r.component_type} × {r.units_requested}
                      <div className="cx-faint">{r.target_blood_bank_name} · {r.patient_name_or_alias}</div>
                    </div>
                    <Badge tone={STATUS_TONE[r.status] || "muted"}>{words(r.status)}</Badge>
                    {r.status === "SUBMITTED" && (
                      <button className="btn-sm" disabled={busy} onClick={() => act("blood/action", { action: "ACCEPT_REQUEST", request_id: r.request_id }, r.request_id + " accepted and units reserved")}>Accept</button>
                    )}
                    {r.status === "ACCEPTED_RESERVED" && (
                      <button className="btn-sm" disabled={busy} onClick={() => act("blood/action", { action: "DISPATCH_TRANSFER", request_id: r.request_id }, r.request_id + " dispatched")}>Dispatch</button>
                    )}
                  </div>
                ))}
              </div>
            ) : (
              <p className="cx-help">{demo ? "No requests yet. Use Matrix & Request to submit a simulation request." : "No blood bank network is connected."}</p>
            )}

            {data.transfers.length > 0 && (
              <>
                <h4 className="cx-h4">Active &amp; completed transfers</h4>
                <div className="cx-rows">
                  {data.transfers.map((t) => (
                    <div key={t.transfer_id} className="cx-req">
                      <div className="grow">
                        <b>{t.transfer_id}</b> · {t.component_type} · {t.source_name.split("(")[0]} → {t.destination_name}
                        <div className="cx-faint">Courier {t.courier_callsign} · Cold box {t.current_transit_temp_c} °C</div>
                      </div>
                      <Badge tone={/RECEIV|DELIVER/.test(t.transfer_status) ? "ok" : "info"}>{words(t.transfer_status)}</Badge>
                      {/TRANSIT/.test(t.transfer_status) && (
                        <button className="btn-sm" disabled={busy} onClick={() => act("blood/action", { action: "CONFIRM_RECEIPT", transfer_id: t.transfer_id }, "Receipt confirmed for " + t.transfer_id)}>Confirm receipt</button>
                      )}
                    </div>
                  ))}
                </div>
              </>
            )}
          </Card>

          <Card title="Transfusion audit trail" icon={ShieldAlert}>
            {data.audit?.length ? (
              <div className="cx-rows">
                {data.audit.map((a) => (
                  <div key={a.audit_id} className="cx-req">
                    <div className="grow">
                      <b>{words(a.event_type)}</b> · <span className="mono cx-faint">{a.audit_id}</span>
                      <div className="cx-faint">{a.details}</div>
                      <div className="cx-faint">{a.actor} · {a.facility}</div>
                    </div>
                    <Badge tone="muted">{a.timestamp}</Badge>
                  </div>
                ))}
              </div>
            ) : (
              <Empty icon={ShieldAlert} title="No audit events yet">Simulation blood actions are recorded here and hash-chained in the ledger.</Empty>
            )}
          </Card>
        </div>
      )}
    </>
  );
}
