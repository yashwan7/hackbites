import { useMemo, useState } from "react";
import {
  AlertTriangle, Navigation, PackagePlus, Phone, Pill, Search, ShieldAlert,
  Store, TriangleAlert,
} from "lucide-react";
import { Badge, Card, Dialog, Empty, Loading, Seg, Source, Stat } from "../ui";
import { ago, km } from "../format";
import { demo } from "../api";
import { useCare } from "./Patients";

const TONE = (q) => (q === 0 ? "bad" : q <= 5 ? "warn" : "ok");

function Report({ p, cats, act, busy, close }) {
  const [rows, setRows] = useState([{ item: "", category: "emergency", quantity: "", unit: "units" }]);
  const set = (i, k, v) => setRows(rows.map((r, j) => (j === i ? { ...r, [k]: v } : r)));
  return (
    <Dialog title={"Report stock · " + p.name} onClose={close}>
      <p className="cx-muted">Stock entered here is stored as <b>reported</b> with the time, and hash-chained. Enter only what the pharmacy confirmed.</p>
      <div className="cx-chips-wrap">
        {[
          ["Oxygen cylinder", "respiratory", 4, "cylinders"],
          ["Salbutamol inhaler", "respiratory", 8, "units"],
          ["Tourniquet + trauma kit", "trauma", 10, "kits"],
          ["Ringer's lactate 500mL", "fluids", 24, "bags"],
        ].map(([it, c, q, u]) => (
          <button
            key={it}
            type="button"
            className="cx-chipbtn"
            onClick={() => setRows((prev) => (prev.length === 1 && !prev[0].item ? [{ item: it, category: c, quantity: q, unit: u }] : [...prev, { item: it, category: c, quantity: q, unit: u }]))}
          >
            + {it}
          </button>
        ))}
      </div>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          const items = rows.filter((r) => r.item && r.quantity !== "").map((r) => ({ ...r, quantity: +r.quantity }));
          if (items.length && (await act("resources/pharmacies/" + p.id + "/stock", { items }, "Stock reported for " + p.name))) close();
        }}
        className="cx-stockform"
      >
        {rows.map((r, i) => (
          <div key={i}>
            <input type="text" placeholder="Item" maxLength={80} value={r.item} onChange={(e) => set(i, "item", e.target.value)} aria-label="Item" />
            <select value={r.category} onChange={(e) => set(i, "category", e.target.value)} aria-label="Category">
              {Object.entries(cats).map(([k, v]) => (
                <option key={k} value={k}>{v}</option>
              ))}
            </select>
            <input type="number" min="0" placeholder="Qty" value={r.quantity} onChange={(e) => set(i, "quantity", e.target.value)} aria-label="Quantity" />
            <input type="text" maxLength={20} value={r.unit} onChange={(e) => set(i, "unit", e.target.value)} aria-label="Unit" />
          </div>
        ))}
        <div className="cx-split">
          <button type="button" className="btn-sm" onClick={() => setRows([...rows, { item: "", category: "general", quantity: "", unit: "units" }])}>Add row</button>
          <span className="grow" />
          <button className="btn-primary" disabled={busy}>Save reported stock</button>
        </div>
      </form>
    </Dialog>
  );
}

export default function Pharmacy({ ov, res, act, busy }) {
  const { data: careData } = useCare(ov);
  const [q, setQ] = useState("");
  const [cat, setCat] = useState("all");
  const [lowOnly, setLowOnly] = useState(false);
  const [view, setView] = useState("matrix");
  const [report, setReport] = useState(null);

  const items = useMemo(() => {
    if (!res) return [];
    const out = [];
    res.pharmacies.forEach((p) => p.stock.forEach((s) => out.push({ ...s, p })));
    return out;
  }, [res]);

  if (!res) return <Loading lines={6} />;

  // Derive clinical supply demand from active casualties' observed red flags only.
  const activeFlags = new Set((careData?.items || []).flatMap((c) => c.red_flags || []));
  const clinicalNeeds = [];
  if ([...activeFlags].some((f) => /smoke|respir|asthma|airway/.test(f))) {
    clinicalNeeds.push(["respiratory", "Smoke / airway flags active → check Respiratory stock"]);
  }
  if ([...activeFlags].some((f) => /hemorrhag|bleed|burn|fracture|trauma/.test(f))) {
    clinicalNeeds.push(["trauma", "Trauma / hemorrhage flags active → check Trauma stock"]);
  }
  const reportedAllergies = res.incident?.allergies || ov?.room?.incident?.allergies;

  const ql = q.trim().toLowerCase();
  const shown = items.filter((s) =>
    (cat === "all" || s.category === cat) &&
    (!lowOnly || s.quantity <= 5) &&
    (!ql || s.item.toLowerCase().includes(ql) || s.p.name.toLowerCase().includes(ql)),
  );
  const names = [...new Set(shown.map((s) => s.item))].sort();
  const low = items.filter((s) => s.quantity <= 5);
  const reported = res.pharmacies.filter((p) => p.stock_source === "reported").length;

  return (
    <>
      {reportedAllergies && (
        <div className="cx-alertbox bad">
          <ShieldAlert />
          <span className="grow">
            <b>Badge Allergy Alert:</b> Patient reported allergies: <b>{reportedAllergies}</b>. Cross-check before any dispensing.
          </span>
        </div>
      )}

      {clinicalNeeds.length > 0 && (
        <div className="cx-alertbox">
          <AlertTriangle />
          <div className="grow cx-split">
            {clinicalNeeds.map(([k, msg]) => (
              <button key={k} className={"cx-chipbtn" + (cat === k ? " on" : "")} onClick={() => setCat(cat === k ? "all" : k)}>
                {msg}
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="cx-grid k4">
        <Stat icon={Store} tone="violet" label="Pharmacies listed" value={res.pharmacies.length} note="Directory · confirm by phone" />
        <Stat icon={Pill} tone="teal" label="With stock data" value={res.pharmacies.filter((p) => p.stock.length).length} note={demo ? "Simulation + reported" : "Reported only"} />
        <Stat icon={TriangleAlert} tone="amber" label="Low or out (≤ 5)" value={low.length} note="Items needing restock" />
        <Stat icon={PackagePlus} tone="blue" label="Reported feeds" value={reported} note="Hash-chained into ledger" />
      </div>

      <Card
        title="Medicine availability"
        icon={Pill}
        action={
          <>
            <button className={"cx-chipbtn" + (lowOnly ? " on" : "")} onClick={() => setLowOnly((v) => !v)}>
              Low stock ({low.length})
            </button>
            <div className="cx-search" style={{ width: 220 }}>
              <Search />
              <input type="search" placeholder="Search medicine or pharmacy" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search medicine" />
            </div>
            <Seg label="View" value={view} onChange={setView} options={[["matrix", "Matrix"], ["list", "List"]]} />
          </>
        }
        flush
      >
        <div className="cx-chips-wrap" style={{ padding: "4px 16px 10px" }}>
          <button className={"cx-chipbtn" + (cat === "all" ? " on" : "")} onClick={() => setCat("all")}>All categories</button>
          {Object.entries(res.categories).map(([k, v]) => (
            <button key={k} className={"cx-chipbtn" + (cat === k ? " on" : "")} onClick={() => setCat(k)}>{v}</button>
          ))}
        </div>
        {!shown.length ? (
          <Empty icon={Pill} title="No stock matches">{demo ? "Try clearing Low stock or category filters." : "No pharmacy has reported stock to this gateway yet. Use Report stock below."}</Empty>
        ) : view === "matrix" ? (
          <div className="cx-scroll">
            <table className="cx-table">
              <thead>
                <tr>
                  <th>Item</th>
                  {res.pharmacies.map((p) => (
                    <th key={p.id} className="r" title={p.name}>{p.name.split(",")[0].replace("Pharmacy", "").trim().slice(0, 16)}<div className="cx-faint" style={{ textTransform: "none", letterSpacing: 0 }}>{km(p.distance_km)}</div></th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {names.map((n) => (
                  <tr key={n}>
                    <td>{n}</td>
                    {res.pharmacies.map((p) => {
                      const s = p.stock.find((x) => x.item === n);
                      return <td key={p.id} className="r">{s ? <Badge tone={TONE(s.quantity)}>{s.quantity}</Badge> : <span className="cx-faint">—</span>}</td>;
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="cx-scroll">
            <table className="cx-table">
              <thead>
                <tr>
                  <th>Item</th>
                  <th>Pharmacy</th>
                  <th className="r">Distance</th>
                  <th className="r">Quantity</th>
                  <th>Source</th>
                  <th>Updated</th>
                </tr>
              </thead>
              <tbody>
                {shown.sort((a, b) => a.p.distance_km - b.p.distance_km).map((s) => (
                  <tr key={s.p.id + s.item}>
                    <td>{s.item}<div className="cx-faint">{res.categories[s.category]}</div></td>
                    <td>{s.p.name}</td>
                    <td className="r tnum">{km(s.p.distance_km)}</td>
                    <td className="r"><Badge tone={TONE(s.quantity)}>{s.quantity} {s.unit}</Badge></td>
                    <td><Source kind={s.source} /></td>
                    <td className="tnum">{ago(s.reported_at * 1000)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <div className="cx-grid k3">
        {res.pharmacies.map((p) => (
          <Card key={p.id} title={p.name} icon={Store} action={<Badge tone={{ available: "ok", limited: "warn", unavailable: "bad", unknown: "muted" }[p.stock_status]}>{{ available: "In stock", limited: "Low stock", unavailable: "Out of stock", unknown: "Not reported" }[p.stock_status]}</Badge>}>
            <p className="cx-faint">{p.address}</p>
            <p className="cx-help" style={{ margin: "6px 0" }}>{km(p.distance_km)} · ~{p.eta_min_est} min · {p.hours}</p>
            <div className="cx-split">
              <a className="btn btn-sm" href={"https://www.google.com/maps/dir/?api=1&destination=" + p.lat + "," + p.lng} target="_blank" rel="noreferrer"><Navigation />Directions</a>
              {p.phone && <a className="btn btn-sm" href={"tel:" + p.phone.replace(/[^+\d]/g, "")}><Phone />Call</a>}
              <button className="btn-sm" onClick={() => setReport(p)}><PackagePlus />Report stock</button>
            </div>
          </Card>
        ))}
      </div>
      {report && <Report p={report} cats={res.categories} act={act} busy={busy} close={() => setReport(null)} />}
    </>
  );
}
