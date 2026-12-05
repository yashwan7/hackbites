import { useState } from "react";
import { BarChart3, Coins, Gauge, History, Leaf, Play, Square, Zap } from "lucide-react";
import { Badge, Card, Empty, Row, Source, Stat } from "../ui";
import { LineChart, Legend } from "../charts";
import { duration, num, stamp, words } from "../format";
import { demo } from "../api";
import { useHistory } from "./useHistory";

export default function Carbon({ ov, st, act, busy }) {
  const history = useHistory(ov.ledger.count);
  const e = st.energy;
  const c = ov.carbon;
  const w = ov.wallet;
  const open = e.runs.find((r) => r.stop == null);
  const cmp = e.comparison || {};
  const base = e.runs.find((r) => r.id === cmp.baseline_id);
  const opt = e.runs.find((r) => r.id === cmp.optimized_id);
  const maxW = Math.max(base?.mean_w || 0, opt?.mean_w || 0, 0.0001);
  const pts = (history?.points || []).filter((p) => p.power_w != null);
  const [sale, setSale] = useState({ credits: "", buyer: "", action: "RETIRE" });
  const measured = demo ? "demo" : "measured";

  return (
    <>
      <div className="cx-grid k4">
        <Stat icon={Zap} tone="amber" label="Power now" value={num(e.power_w, 2)} unit="W" note={e.power_w == null ? "Waiting for a validated DC pair" : (demo ? "Simulated" : "Measured") + " DC fan circuit"} />
        <Stat icon={Gauge} tone="teal" label="Integrated energy" value={num(e.wh, 3)} unit="Wh" note={"Over " + duration(e.seconds) + " of valid samples"} />
        <Stat icon={Leaf} tone="teal" label="Energy avoided" value={num(c.kwh_saved * 1000, 2)} unit="Wh" note={"Estimated vs a " + c.baseline_power_w + " W configured baseline"} />
        <Stat icon={Leaf} tone="blue" label="CO₂e avoided" value={num(c.co2_avoided_kg * 1000, 1)} unit="g" note={"Estimated · " + c.factor + " kg/kWh (" + c.factor_id + ")"} />
      </div>

      <div className="cx-grid wide">
        <Card title="Fan circuit power" icon={Zap} action={<Source kind={measured} />}>
          {pts.length > 1 ? (
            <>
              <LineChart points={pts} series={[{ key: "power_w", label: "Power", color: "#fbbf24", unit: " W", digits: 2 }]} domain={[0, null]} />
              <Legend series={[{ key: "p", label: "Validated DC power", unit: " W", color: "#fbbf24" }]} />
            </>
          ) : (
            <Empty icon={Zap} title="No validated power samples">Power appears only from a validated DC voltage and current pair.</Empty>
          )}
        </Card>
        <Card title="Baseline vs optimized" icon={BarChart3} action={<Badge tone={cmp.status === "available" ? "ok" : "muted"}>{words(cmp.status || "no_pair")}</Badge>}>
          {base && opt ? (
            <div className="cx-bars">
              {[["Baseline", base, "#94a3b8"], ["Optimized", opt, "#2dd4bf"]].map(([name, r, col]) => (
                <div key={name}>
                  <span>
                    {name} <small className="cx-faint">#{r.id}</small>
                  </span>
                  <div className="bar">
                    <i style={{ width: ((r.mean_w || 0) / maxW) * 100 + "%", background: col }} />
                  </div>
                  <b className="tnum">{num(r.mean_w, 2)} W</b>
                </div>
              ))}
              <Row label={e.comparison_wh < 0 ? "Extra energy used" : "Energy avoided"}>{num(e.comparison_wh == null ? null : Math.abs(e.comparison_wh), 4, " Wh")}</Row>
              <p className="cx-faint">Mean power difference × covered comparison hours. Unequal conditions or coverage limit this estimate.</p>
            </div>
          ) : (
            <p className="cx-help">Record a baseline period, stop it, then record an optimized period under similar conditions. The comparison needs valid samples in both.</p>
          )}
          <div className="cx-split" style={{ marginTop: 12 }}>
            {open ? (
              <button disabled={busy} onClick={() => act("runs/stop", {}, "Period stopped")}>
                <Square />
                Stop {open.mode === "baseline" ? "baseline" : "optimized"} period
              </button>
            ) : (
              ["baseline", "optimized"].map((m) => (
                <button key={m} disabled={busy || e.power_w == null} onClick={() => act("runs/start", { mode: m }, words(m) + " period started")}>
                  <Play />
                  Start {m}
                </button>
              ))
            )}
          </div>
          {open && <p className="cx-faint" style={{ marginTop: 8 }}>{open.seconds > 0 ? duration(open.seconds) + " of usable readings so far." : "Waiting for two valid samples in this period."}</p>}
        </Card>
      </div>

      <Card title="Measurement periods" icon={History} flush>
        {e.runs.length ? (
          <div className="cx-scroll">
            <table className="cx-table">
              <thead>
                <tr>
                  <th>Period</th>
                  <th>Mode</th>
                  <th>Started</th>
                  <th className="r">Mean power</th>
                  <th className="r">Covered</th>
                  <th className="r">Energy</th>
                  <th className="r">Coverage</th>
                </tr>
              </thead>
              <tbody>
                {e.runs.map((r) => (
                  <tr key={r.id}>
                    <td className="mono">#{r.id}</td>
                    <td>
                      {words(r.mode)} {r.stop == null && <Badge tone="info">In progress</Badge>}
                    </td>
                    <td className="tnum">{stamp(r.start)}</td>
                    <td className="r tnum">{num(r.mean_w, 3, " W")}</td>
                    <td className="r tnum">{duration(r.seconds)}</td>
                    <td className="r tnum">{num(r.wh, 4, " Wh")}</td>
                    <td className="r tnum">{r.coverage_fraction == null ? "—" : num(r.coverage_fraction * 100, 1, "%")}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty icon={History} title="No periods recorded">A fan rating alone cannot establish savings.</Empty>
        )}
      </Card>

      <div className="cx-grid k2">
        <Card title="Demo credit ledger" icon={Coins} action={<Badge tone="demo">Not issued credits</Badge>}>
          <div className="cx-rows">
            <Row label="Ledger credits">{num(w.total_credits, 4)}</Row>
            <Row label="Available (70% share)">{num(w.available, 4)}</Row>
            <Row label="Resilience pool (30%)">{num(w.resilience_30_pct, 4)}</Row>
            <Row label="Notional value">₹{num(w.inr_value, 2)} at ₹{w.price}/credit</Row>
            <Row label="Rate">{w.credits_per_kg} credits per kg CO₂e</Row>
          </div>
          <p className="cx-faint" style={{ marginTop: 8 }}>Internal ledger units derived from estimated CO₂e. No carbon credit has been verified, issued or sold to a market.</p>
        </Card>
        <Card title="Record a transfer" icon={Coins}>
          <form
            className="cx-form"
            onSubmit={async (ev) => {
              ev.preventDefault();
              if (await act("carbon/sale", { ...sale, credits: +sale.credits }, "Ledger entry recorded")) setSale({ credits: "", buyer: "", action: sale.action });
            }}
          >
            <label>
              Credits
              <input type="number" step="0.0001" min="0.0001" max={w.available || undefined} required value={sale.credits} onChange={(x) => setSale({ ...sale, credits: x.target.value })} />
            </label>
            <label>
              Counterparty
              <input type="text" maxLength={100} required value={sale.buyer} onChange={(x) => setSale({ ...sale, buyer: x.target.value })} placeholder="e.g. Facilities team" />
            </label>
            <label>
              Action
              <select value={sale.action} onChange={(x) => setSale({ ...sale, action: x.target.value })}>
                <option value="RETIRE">Retire</option>
                <option value="SELL">Transfer</option>
              </select>
            </label>
            <button className="btn-primary" disabled={busy || !w.available}>
              Record entry
            </button>
          </form>
          {w.transactions?.length ? (
            <div className="cx-rows" style={{ marginTop: 10 }}>
              {w.transactions.slice(0, 4).map((t, i) => (
                <Row key={i} label={words(t.tx_type || t.action) + " · " + (t.counterparty || "")}>{num(t.credits_amount, 4)}</Row>
              ))}
            </div>
          ) : (
            <p className="cx-faint" style={{ marginTop: 10 }}>No ledger transfers yet. Entries are hash-chained on this gateway.</p>
          )}
        </Card>
      </div>
    </>
  );
}
