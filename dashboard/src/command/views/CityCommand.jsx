import { useMemo, useState } from "react";
import {
  Ambulance, ArrowUpRight, Building2, Crosshair, Droplet, Hospital, MapPin, Navigation, Phone, Pill, Search,
  ShieldAlert, Siren, Truck, X,
} from "lucide-react";
import CommandMap, { KINDS, unitState } from "../map/CommandMap";
import { Badge, Card, Empty, Loading, Row, Seg, Source, Stat } from "../ui";
import { ago, km, num, reason, words } from "../format";
import { demo } from "../api";

const TABS = [
  ["all", "All"],
  ["hospital", "Hospitals"],
  ["pharmacy", "Pharmacy"],
  ["blood", "Blood"],
  ["ambulance", "Units"],
];
const UNIT_LABEL = { available: "Available", offered: "Offer pending", assigned: "Assigned", busy: "Busy", offline: "Offline / stale GPS" };
const UNIT_TONE = { available: "ok", offered: "warn", assigned: "info", busy: "warn", offline: "muted" };
const SINGULAR = { hospital: "Hospital", pharmacy: "Pharmacy", blood: "Blood bank", ambulance: "Ambulance" };
const STOCK_TONE = { available: "ok", limited: "warn", unavailable: "bad", unknown: "muted" };
const STOCK_LABEL = { available: "In stock", limited: "Low stock", unavailable: "Out of stock", unknown: "Stock not reported" };

function directions(from, to) {
  return "https://www.google.com/maps/dir/?api=1&origin=" + from.lat + "," + from.lng + "&destination=" + to.lat + "," + to.lng + "&travelmode=driving";
}

function bloodMatch(bank, group, compat) {
  if (!group || !bank.inventory_by_group) return null;
  const exact = bank.inventory_by_group[group] || 0;
  const compatible = (compat[group] || []).reduce((s, g) => s + (bank.inventory_by_group[g] || 0), 0);
  return { exact, compatible };
}

function availability(it, ctx) {
  switch (it.kind) {
    case "hospital":
      return it.capacity.icu_available == null
        ? <Badge tone="muted">Capacity not reported</Badge>
        : <Badge tone={it.capacity.icu_available > 0 ? "ok" : "bad"}>{it.capacity.icu_available} ICU free</Badge>;
    case "pharmacy":
      return <Badge tone={STOCK_TONE[it.stock_status]}>{STOCK_LABEL[it.stock_status]}</Badge>;
    case "blood": {
      const m = bloodMatch(it, ctx.group, ctx.compat);
      if (!it.inventory_by_group) return <Badge tone="muted">Inventory not reported</Badge>;
      if (!m) return <Badge tone="muted">{Object.values(it.inventory_by_group).reduce((a, b) => a + b, 0)} units listed</Badge>;
      return m.exact > 0 ? <Badge tone="ok">{m.exact} × {ctx.group}</Badge> : m.compatible > 0 ? <Badge tone="warn">{m.compatible} compatible</Badge> : <Badge tone="bad">No match</Badge>;
    }
    case "ambulance": {
      const s = unitState(it);
      return <Badge tone={UNIT_TONE[s]}>{UNIT_LABEL[s]}</Badge>;
    }
    default:
      return null;
  }
}

function ResourceRow({ it, ctx, selected, onSelect }) {
  const K = KINDS[it.kind];
  return (
    <button className={"cx-res" + (selected ? " sel" : "")} onClick={() => onSelect(it.kind, it.id)} aria-pressed={selected}>
      <span className="ico" style={{ "--c": K.color }}>
        <K.Icon />
      </span>
      <span className="txt">
        <b>{it.name}</b>
        <small>
          {km(it.distance_km)} · ~{it.eta_min_est} min
          {it.kind === "ambulance" ? " · " + it.vehicle_type.split(" (")[0] : it.kind === "pharmacy" && it.listed_24x7 ? " · listed 24 h" : ""}
        </small>
      </span>
      <span className="av">{availability(it, ctx)}</span>
    </button>
  );
}

function Detail({ it, data, ctx, act, busy, close }) {
  const K = KINDS[it.kind];
  const [group, setGroup] = useState(ctx.group || "O-");
  const [units, setUnits] = useState(2);
  const [component, setComponent] = useState("PRBC");
  const anchor = data.anchor;
  return (
    <aside className="cx-detail" aria-label={it.name + " details"}>
      <div className="cx-detail-head" style={{ "--c": K.color }}>
        <span className="ico">
          <K.Icon />
        </span>
        <div className="grow">
          <small>{SINGULAR[it.kind]}</small>
          <h3>{it.name}</h3>
        </div>
        <button className="btn-ghost btn-icon btn-sm" aria-label="Close details" onClick={close}>
          <X />
        </button>
      </div>
      <div className="cx-detail-body">
        <div className="cx-split">
          {availability(it, ctx)}
          <Source kind={it.source} />
          {it.nearest_emergency && <Badge tone="info" icon={ShieldAlert}>Nearest emergency-capable</Badge>}
        </div>
        <div className="cx-kv">
          <div>
            <small>Distance</small>
            <b>{km(it.distance_km)}</b>
          </div>
          <div>
            <small>Est. travel</small>
            <b>~{it.eta_min_est} min</b>
          </div>
          <div>
            <small>From</small>
            <b>{anchor.kind === "incident" ? "Open SOS" : "Building"}</b>
          </div>
        </div>
        {it.address && (
          <p className="cx-help">
            <MapPin size={13} style={{ verticalAlign: -2, marginRight: 6 }} />
            {it.address}
          </p>
        )}
        <div className="cx-split">
          <a className="btn btn-primary btn-sm" href={directions(anchor, it)} target="_blank" rel="noreferrer">
            <Navigation />
            Directions
          </a>
          {it.phone && (
            <a className="btn btn-sm" href={"tel:" + it.phone.replace(/[^+\d]/g, "")}>
              <Phone />
              {it.phone}
            </a>
          )}
        </div>

        {it.kind === "hospital" && (
          <>
            <h4>Capacity</h4>
            {it.capacity.source === "none" ? (
              <p className="cx-help">No capacity feed is connected. Confirm beds and ICU availability by phone before transfer.</p>
            ) : (
              <div className="cx-rows">
                <Row label="ICU beds free">{num(it.capacity.icu_available)}</Row>
                <Row label="Total beds">{num(it.capacity.total_beds)}</Row>
                <Row label="Source">
                  <Source kind={it.capacity.source} />
                </Row>
              </div>
            )}
            <h4>Listed services</h4>
            <div className="cx-chips-wrap">
              {it.capabilities.map((c) => (
                <span key={c} className="cx-tag">{c}</span>
              ))}
            </div>
          </>
        )}

        {it.kind === "pharmacy" && (
          <>
            <div className="cx-rows">
              <Row label="Hours">{it.hours}</Row>
              <Row label="Stock source">
                <Source kind={it.stock_source} />
              </Row>
              {it.stock_updated_at && <Row label="Stock updated">{ago(it.stock_updated_at)}</Row>}
            </div>
            <h4>Categories</h4>
            <div className="cx-chips-wrap">
              {it.categories.map((c) => (
                <span key={c} className={"cx-tag" + (ctx.category === c ? " on" : "")}>{data.categories[c]}</span>
              ))}
            </div>
            <h4>Stock</h4>
            {it.stock.length ? (
              <table className="cx-table">
                <thead>
                  <tr>
                    <th>Item</th>
                    <th className="r">Qty</th>
                  </tr>
                </thead>
                <tbody>
                  {it.stock.map((s) => (
                    <tr key={s.item}>
                      <td>
                        {s.item}
                        <div className="cx-faint">{data.categories[s.category]}</div>
                      </td>
                      <td className="r tnum">
                        <Badge tone={s.quantity === 0 ? "bad" : s.quantity <= 5 ? "warn" : "ok"}>
                          {s.quantity} {s.unit}
                        </Badge>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <p className="cx-help">No stock has been reported for this pharmacy. Its categories come from the directory listing, not inventory. Call to confirm.</p>
            )}
            {it.stock_source === "demo" && <p className="cx-faint">Simulation stock for the drill. Not real inventory.</p>}
          </>
        )}

        {it.kind === "blood" && (
          <>
            <h4>Inventory by group</h4>
            {it.inventory_by_group ? (
              <div className="cx-bloodgrid">
                {data.blood_groups.map((g) => {
                  const compat = ctx.group && (ctx.compat[ctx.group] || []).includes(g);
                  return (
                    <div key={g} className={(g === ctx.group ? "exact " : compat ? "compat " : "") + (it.inventory_by_group[g] ? "" : "zero")}>
                      <b>{g}</b>
                      <span className="tnum">{it.inventory_by_group[g]}</span>
                    </div>
                  );
                })}
              </div>
            ) : (
              <p className="cx-help">No blood bank inventory feed is connected. Call the bank to confirm stock.</p>
            )}
            {ctx.group && it.inventory_by_group && <p className="cx-faint">Outlined: {ctx.group} red-cell compatible donor groups. Units are released, screened units in the simulation.</p>}
            <h4>Request units</h4>
            {demo ? (
              <form
                className="cx-form"
                onSubmit={(e) => {
                  e.preventDefault();
                  act("resources/blood/request", { bank_id: it.id, blood_group: group, units: +units, component }, "Blood request submitted to " + it.name + " (simulation)");
                }}
              >
                <label>
                  Group
                  <select value={group} onChange={(e) => setGroup(e.target.value)}>
                    {data.blood_groups.map((g) => (
                      <option key={g}>{g}</option>
                    ))}
                  </select>
                </label>
                <label>
                  Component
                  <select value={component} onChange={(e) => setComponent(e.target.value)}>
                    <option value="PRBC">Packed red cells</option>
                    <option value="WHOLE_BLOOD">Whole blood</option>
                    <option value="FFP">Plasma (FFP)</option>
                    <option value="PLATELETS">Platelets</option>
                  </select>
                </label>
                <label>
                  Units
                  <input type="number" min="1" max="6" value={units} onChange={(e) => setUnits(e.target.value)} />
                </label>
                <button className="btn-primary" disabled={busy}>
                  <Droplet />
                  Submit request
                </button>
              </form>
            ) : (
              <p className="cx-help">Requests need a connected blood bank network. Use the phone number above. Requests in Simulation go through the drill network.</p>
            )}
          </>
        )}

        {it.kind === "ambulance" && (
          <>
            <div className="cx-rows">
              <Row label="Callsign">{it.callsign}</Row>
              <Row label="Type">{it.vehicle_type}</Row>
              <Row label="Fleet status">{words(it.status)}</Row>
              <Row label="Crew">{it.crew || "—"}</Row>
              <Row label="GPS age">{it.stale_gps ? "Stale" : it.gps_age_s == null ? "—" : it.gps_age_s + " s"}</Row>
            </div>
            <div className="cx-chips-wrap">
              {it.equipment.map((c) => (
                <span key={c} className="cx-tag">{c}</span>
              ))}
            </div>
            {it.assigned ? (
              <Badge tone="info" icon={Truck}>Assigned to the open SOS</Badge>
            ) : it.offer ? (
              <button className="btn-primary" disabled={busy} onClick={() => act("response/assign", { ambulance_id: it.id }, it.callsign + " assigned to the SOS")}>
                <Truck />
                Assign to open SOS
              </button>
            ) : (
              <p className="cx-help">{data.incident ? "This unit has no pending offer for the open SOS." : "Units receive offers when an SOS is open. Assignment uses the dispatch engine."}</p>
            )}
            <p className="cx-faint">Simulated fleet position. No vehicle-location feed is connected.</p>
          </>
        )}
      </div>
    </aside>
  );
}

export default function CityCommand({ data, act, busy, go }) {
  const [tab, setTab] = useState("all");
  const [query, setQuery] = useState("");
  const [maxKm, setMaxKm] = useState(0);
  const [category, setCategory] = useState("");
  const [open24, setOpen24] = useState(false);
  const [inStock, setInStock] = useState(false);
  const [group, setGroup] = useState(null);
  const [emergencyOnly, setEmergencyOnly] = useState(false);
  const [unitFilter, setUnitFilter] = useState("all");
  const [layers, setLayers] = useState(() => new Set(Object.keys(KINDS)));
  const [selected, setSelected] = useState(null);

  const activeGroup = group ?? data?.incident?.blood_group ?? null;
  const ctx = { group: activeGroup, compat: data?.rbc_compatible || {}, category };

  const list = useMemo(() => {
    if (!data) return [];
    const q = query.trim().toLowerCase();
    const pools = { hospital: data.hospitals, pharmacy: data.pharmacies, blood: data.blood_banks, ambulance: data.ambulances };
    const kinds = tab === "all" ? Object.keys(pools) : [tab];
    return kinds
      .flatMap((k) => pools[k])
      .filter((it) => {
        if (maxKm && it.distance_km > maxKm) return false;
        if (q) {
          const hay = [it.name, it.address, it.callsign, ...(it.capabilities || []), ...(it.stock || []).map((s) => s.item)].join(" ").toLowerCase();
          if (!hay.includes(q)) return false;
        }
        if (it.kind === "pharmacy") {
          if (category && !it.categories.includes(category)) return false;
          if (open24 && !it.listed_24x7) return false;
          if (inStock && !(category ? it.stock.some((s) => s.category === category && s.quantity > 0) : it.stock.some((s) => s.quantity > 0))) return false;
        }
        if (it.kind === "hospital" && emergencyOnly && !it.emergency) return false;
        if (it.kind === "ambulance" && unitFilter !== "all" && unitState(it) !== unitFilter) return false;
        return true;
      })
      .sort((a, b) => {
        if (tab === "blood" && activeGroup) {
          const ma = bloodMatch(a, activeGroup, ctx.compat);
          const mb = bloodMatch(b, activeGroup, ctx.compat);
          const sa = ma ? (ma.exact > 0 ? 0 : ma.compatible > 0 ? 1 : 2) : 3;
          const sb = mb ? (mb.exact > 0 ? 0 : mb.compatible > 0 ? 1 : 2) : 3;
          if (sa !== sb) return sa - sb;
        }
        return a.distance_km - b.distance_km;
      });
    // ctx.compat is derived from data
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, tab, query, maxKm, category, open24, inStock, emergencyOnly, unitFilter, activeGroup]);

  if (!data) {
    return (
      <Card title="City Command">
        <Loading lines={6} />
      </Card>
    );
  }

  const visible = new Set(list.map((x) => x.id));
  const highlight = new Set();
  if (activeGroup)
    data.blood_banks.forEach((b) => {
      const m = bloodMatch(b, activeGroup, ctx.compat);
      if (m && m.exact > 0) highlight.add(b.id);
    });
  data.hospitals.forEach((h) => h.nearest_emergency && highlight.add(h.id));
  data.ambulances.forEach((a) => (a.offer || a.assigned) && highlight.add(a.id));

  const all = [...data.hospitals, ...data.pharmacies, ...data.blood_banks, ...data.ambulances];
  const sel = selected && all.find((x) => x.kind === selected.kind && x.id === selected.id);
  const onSelect = (kind, id) => {
    setSelected({ kind, id });
    if (!layers.has(kind)) setLayers(new Set([...layers, kind]));
  };

  const available = data.ambulances.filter((a) => unitState(a) === "available").length;
  const offered = data.ambulances.filter((a) => a.offer).length;
  const nearestEr = data.hospitals.find((h) => h.nearest_emergency);
  const withStock = data.pharmacies.filter((p) => p.stock.some((s) => s.quantity > 0)).length;
  const matchBanks = activeGroup ? data.blood_banks.filter((b) => (bloodMatch(b, activeGroup, ctx.compat)?.exact || 0) > 0).length : null;
  const counts = {
    all: data.hospitals.length + data.pharmacies.length + data.blood_banks.length + data.ambulances.length,
    hospital: data.hospitals.length,
    pharmacy: data.pharmacies.length,
    blood: data.blood_banks.length,
    ambulance: data.ambulances.length,
  };

  return (
    <>
      <div className="cx-grid k4">
        <Stat icon={Siren} tone="red" label="Open SOS" value={data.incident ? 1 : 0} note={data.incident ? (data.incident.acknowledged ? "Acknowledged · " : "Awaiting acknowledgement · ") + "Room A · " + reason(data.incident.flags?.[0]) : "No active incident"} />
        <Stat icon={Hospital} tone="blue" label="Nearest emergency care" value={nearestEr ? "~" + nearestEr.eta_min_est : "—"} unit={nearestEr ? "min" : ""} note={nearestEr ? nearestEr.name + " · " + km(nearestEr.distance_km) : "No emergency-capable listing"} />
        <Stat icon={Ambulance} tone="amber" label="Units available" value={available} unit={"/ " + data.ambulances.length} note={offered ? offered + " offers pending for the SOS" : "Simulated fleet"} />
        {activeGroup ? (
          <Stat icon={Droplet} tone="pink" label={"Banks with " + activeGroup} value={matchBanks} unit={"/ " + data.blood_banks.length} note={data.blood_banks[0]?.inventory_source === "none" ? "No inventory feed" : "Simulation inventory"} />
        ) : (
          <Stat icon={Pill} tone="violet" label="Pharmacies with stock" value={withStock} unit={"/ " + data.pharmacies.length} note={demo ? "Includes simulation stock" : "Reported stock only"} />
        )}
      </div>

      <div className={"cx-city" + (sel ? " has-detail" : "")}>
        <Card className="cx-respanel" title="Resources" icon={Building2} sub={"near " + (data.anchor.kind === "incident" ? "open SOS" : "Room A")} flush>
          <div className="cx-resfilters">
            <Seg label="Resource type" value={tab} onChange={(t) => setTab(t)} options={TABS.map(([v, t]) => [v, t, counts[v]])} />
            <div className="cx-search">
              <Search />
              <input type="search" placeholder={tab === "pharmacy" ? "Search pharmacy, area or medicine" : "Search name, area or service"} value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search resources" />
            </div>
            <div className="cx-split">
              <select aria-label="Maximum distance" value={maxKm} onChange={(e) => setMaxKm(+e.target.value)}>
                <option value={0}>Any distance</option>
                <option value={1}>Within 1 km</option>
                <option value={2}>Within 2 km</option>
                <option value={3}>Within 3 km</option>
                <option value={5}>Within 5 km</option>
              </select>
              {tab === "hospital" && (
                <label className="cx-check">
                  <input type="checkbox" checked={emergencyOnly} onChange={(e) => setEmergencyOnly(e.target.checked)} />
                  Emergency capable
                </label>
              )}
              {tab === "ambulance" && (
                <select aria-label="Unit status" value={unitFilter} onChange={(e) => setUnitFilter(e.target.value)}>
                  <option value="all">All statuses</option>
                  {Object.entries(UNIT_LABEL).map(([k, v]) => (
                    <option key={k} value={k}>{v}</option>
                  ))}
                </select>
              )}
              {tab === "pharmacy" && (
                <>
                  <label className="cx-check">
                    <input type="checkbox" checked={open24} onChange={(e) => setOpen24(e.target.checked)} />
                    Listed 24 h
                  </label>
                  <label className="cx-check">
                    <input type="checkbox" checked={inStock} onChange={(e) => setInStock(e.target.checked)} />
                    In stock
                  </label>
                </>
              )}
            </div>
            {tab === "pharmacy" && (
              <div className="cx-chips-wrap">
                <button className={"cx-chipbtn" + (!category ? " on" : "")} onClick={() => setCategory("")}>All categories</button>
                {Object.entries(data.categories).map(([k, v]) => (
                  <button key={k} className={"cx-chipbtn" + (category === k ? " on" : "")} onClick={() => setCategory(category === k ? "" : k)}>
                    {v}
                  </button>
                ))}
              </div>
            )}
            {tab === "blood" && (
              <div className="cx-groups" role="group" aria-label="Blood group">
                {data.blood_groups.map((g) => (
                  <button key={g} aria-pressed={activeGroup === g} onClick={() => setGroup(activeGroup === g ? "" : g)}>
                    {g}
                  </button>
                ))}
              </div>
            )}
          </div>
          <div className="cx-reslist" role="list">
            {list.length ? (
              list.map((it) => <ResourceRow key={it.kind + it.id} it={it} ctx={ctx} selected={sel === it} onSelect={onSelect} />)
            ) : (
              <Empty icon={Search} title="No matching resources">
                Widen the distance or clear a filter.
              </Empty>
            )}
          </div>
          <div className="cx-resfoot">
            <span>{list.length} shown · sorted by {tab === "blood" && activeGroup ? "match, then " : ""}distance</span>
            <span title={Object.values(data.provenance).join("\n")}>Data sources ⓘ</span>
          </div>
        </Card>

        <div className="cx-mapcol">
          <CommandMap data={data} layers={layers} setLayers={setLayers} visible={visible} selected={selected} onSelect={onSelect} highlight={highlight} />
          {data.incident && (
            <button className="cx-mapalert" onClick={() => go("response")}>
              <Siren />
              <b>Open SOS</b> · Room A · {reason(data.incident.flags?.[0])} · {data.incident.acknowledged ? "acknowledged" : "awaiting acknowledgement"}
              <ArrowUpRight />
            </button>
          )}
        </div>

        {sel && <Detail key={sel.kind + sel.id} it={sel} data={data} ctx={ctx} act={act} busy={busy} close={() => setSelected(null)} />}
      </div>

      <div className="cx-grid k3">
        <Card title="Routing" icon={Crosshair}>
          <p className="cx-help">{data.provenance.routes} Directions open your maps app for road guidance when internet is available.</p>
        </Card>
        <Card title="Directory and availability" icon={Building2}>
          <p className="cx-help">
            {data.provenance.directory} Hospital capacity: {data.provenance.hospital_capacity.toLowerCase()}. Blood: {data.provenance.blood_inventory.toLowerCase()}.
          </p>
        </Card>
        <Card title="Recent blood requests" icon={Droplet}>
          {data.blood_requests.length ? (
            <div className="cx-rows">
              {data.blood_requests.slice(0, 3).map((r) => (
                <Row key={r.request_id} label={r.request_id + " · " + r.patient_blood_group + " × " + r.units_requested}>
                  <Badge tone={r.status === "SUBMITTED" ? "warn" : "ok"}>{words(r.status)}</Badge>
                </Row>
              ))}
            </div>
          ) : (
            <p className="cx-help">{demo ? "No drill requests yet. Select a blood bank to raise one." : "No blood bank network is connected."}</p>
          )}
        </Card>
      </div>
    </>
  );
}
