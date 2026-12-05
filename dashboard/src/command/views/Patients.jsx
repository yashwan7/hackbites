import { useEffect, useState } from "react";
import {
  Activity, ArrowRight, ClipboardCopy, ClipboardPlus, Droplet, HeartPulse,
  Hourglass, Search, Siren, UserRound, Users,
} from "lucide-react";
import { Badge, Card, Dialog, Empty, Loading, Row, Stat, useToast } from "../ui";
import { num, stamp, words } from "../format";
import { demo } from "../api";
import { usePoll } from "./usePoll";
import { BAND, BandBadge, GoldenBar, VITALS, formatSbar, shockIndex, useClock, vitalTone } from "./careUi";

function VitalsForm({ c, act, busy, done }) {
  const [v, setV] = useState({});
  const [fall, setFall] = useState(Boolean(c.vitals?.fall_detected));
  return (
    <form
      className="cx-vitals"
      onSubmit={async (e) => {
        e.preventDefault();
        const body = Object.fromEntries(Object.entries(v).filter(([, x]) => x !== "").map(([k, x]) => [k, +x]));
        if (fall) body.fall_detected = true;
        if (await act("care/casualties/" + c.id + "/vitals", body, "Vitals recorded for " + c.label)) done?.();
      }}
    >
      {VITALS.map(([k, label, unit, lo, hi]) => (
        <label key={k}>
          {label} <span className="cx-faint">{unit}</span>
          <input type="number" step="any" min={lo} max={hi} placeholder={c.vitals?.[k] ?? "—"} value={v[k] ?? ""} onChange={(e) => setV({ ...v, [k]: e.target.value })} />
        </label>
      ))}
      <label className="cx-check" style={{ alignSelf: "center" }}>
        <input type="checkbox" checked={fall} onChange={(e) => setFall(e.target.checked)} /> Fall reported
      </label>
      <button className="btn-primary" disabled={busy || (!Object.values(v).some((x) => x !== "") && !fall)}>
        <HeartPulse />
        Record measured values
      </button>
    </form>
  );
}

function Detail({ c, act, busy, now, go, close }) {
  const toast = useToast();
  const si = shockIndex(c.vitals);
  const remaining = c.onset_at + 3600 - now;
  const maxPts = Math.max(1, ...(c.triage.reasons || []).map((r) => r.points));
  const copySbar = async () => {
    try {
      await navigator.clipboard.writeText(formatSbar(c, remaining));
      toast("SBAR brief copied");
    } catch {
      toast("Clipboard unavailable", "bad");
    }
  };
  return (
    <Dialog title={c.label} onClose={close}>
      <div className="cx-split">
        <BandBadge band={c.triage.band} />
        <Badge tone={c.source === "drill" ? "demo" : c.source === "sos" ? "bad" : "info"}>
          {c.source === "drill" ? "Drill fixture" : c.source === "sos" ? "From SOS" : "Staff registered"}
        </Badge>
        <Badge tone="muted">{words(c.status)}</Badge>
        {c.blood_group && <Badge tone="bad">Group {c.blood_group}</Badge>}
        {si != null && (
          <Badge tone={si >= 1.0 ? "bad" : si >= 0.8 ? "warn" : "ok"}>
            Shock Index {si.toFixed(2)}{si >= 1.0 ? " (High)" : ""}
          </Badge>
        )}
      </div>

      <GoldenBar remaining={remaining} />

      <div className="cx-rows">
        {VITALS.map(([k, label, unit]) => {
          const val = c.vitals?.[k];
          const tone = vitalTone(k, val);
          return (
            <Row key={k} label={label}>
              <span className={"cx-vitalcell " + tone}>
                {val == null ? "Not measured" : num(val, k === "temperature" ? 1 : 0) + " " + unit}
              </span>
            </Row>
          );
        })}
        <Row label="Shock index (HR / SBP)">
          {si == null ? <span className="cx-faint">Requires HR &amp; SBP</span> : <b className={si >= 1.0 ? "cx-vitalcell bad" : ""}>{si.toFixed(2)}</b>}
        </Row>
        <Row label="Recorded">{c.vitals_at ? stamp(c.vitals_at) + " · " + c.vitals_by : "No vitals yet"}</Row>
      </div>

      {c.triage.reasons.length > 0 && (
        <div className="cx-stack" style={{ gap: 6 }}>
          <h4 className="cx-h4" style={{ marginTop: 2 }}>Triage rule contributions</h4>
          {c.triage.reasons.map((r) => (
            <div key={r.text} style={{ display: "grid", gridTemplateColumns: "1fr 90px 44px", gap: 8, alignItems: "center", fontSize: 12 }}>
              <span>{r.text}</span>
              <span className="cx-pts">
                <i style={{ width: (r.points / maxPts) * 100 + "%", background: r.points >= 2.5 ? "var(--red)" : "var(--amber)" }} />
              </span>
              <b className="tnum" style={{ textAlign: "right" }}>+{r.points}</b>
            </div>
          ))}
        </div>
      )}

      <div className="cx-split">
        <button className="btn-sm" onClick={copySbar}><ClipboardCopy />Copy SBAR</button>
        {c.blood_group && (
          <button className="btn-sm" onClick={() => { close(); go?.("blood", { group: c.blood_group }); }}>
            <Droplet />Match {c.blood_group} blood
          </button>
        )}
        {c.id && c.status !== "handed_off" && (
          <button className="btn-sm" onClick={() => { close(); go?.("golden", { id: c.id }); }}>
            <Hourglass />Handoff<ArrowRight />
          </button>
        )}
      </div>

      {c.id ? (
        <>
          <VitalsForm c={c} act={act} busy={busy} />
          <div className="cx-split">
            {["waiting", "in_care", "closed"].map((s) => (
              <button key={s} className="btn-sm" disabled={busy || c.status === s} onClick={() => act("care/casualties/" + c.id + "/status", { status: s }, "Status: " + words(s))}>
                {words(s)}
              </button>
            ))}
          </div>
        </>
      ) : (
        <button
          className="btn-primary"
          disabled={busy}
          onClick={async () => (await act("care/casualties", { label: "Room A occupant", incident_id: c.incident_id }, "Casualty registered from the SOS")) && close()}
        >
          <ClipboardPlus />
          Register this SOS casualty
        </button>
      )}
      {c.notes && <p className="cx-faint">{c.notes}</p>}
      <p className="cx-faint">Decision support from recorded values only. Missing vitals stay unmeasured. Not a diagnosis.</p>
    </Dialog>
  );
}

function Register({ act, busy, close }) {
  const [f, setF] = useState({ label: "", onset: 0, group: "", flags: "" });
  return (
    <Dialog title="Register a casualty" onClose={close}>
      <form
        className="cx-form"
        style={{ gridTemplateColumns: "1fr 1fr" }}
        onSubmit={async (e) => {
          e.preventDefault();
          const body = { label: f.label, onset_minutes_ago: +f.onset, red_flags: f.flags.split(",").map((x) => x.trim()).filter(Boolean) };
          if (f.group) body.blood_group = f.group;
          if (await act("care/casualties", body, "Casualty registered")) close();
        }}
      >
        <label style={{ gridColumn: "1 / -1" }}>
          Label (no real names in drills)
          <input type="text" required maxLength={80} value={f.label} onChange={(e) => setF({ ...f, label: e.target.value })} placeholder="e.g. Corridor casualty" />
        </label>
        <label>
          Onset (minutes ago)
          <input type="number" min="0" max="720" value={f.onset} onChange={(e) => setF({ ...f, onset: e.target.value })} />
        </label>
        <label>
          Blood group (if known)
          <select value={f.group} onChange={(e) => setF({ ...f, group: e.target.value })}>
            <option value="">Unknown</option>
            {["O-", "O+", "A-", "A+", "B-", "B+", "AB-", "AB+"].map((g) => (
              <option key={g}>{g}</option>
            ))}
          </select>
        </label>
        <label style={{ gridColumn: "1 / -1" }}>
          Red flags (comma separated, observed only)
          <input type="text" value={f.flags} onChange={(e) => setF({ ...f, flags: e.target.value })} placeholder="e.g. hemorrhage, smoke inhalation" />
        </label>
        <button className="btn-primary" disabled={busy}>Register</button>
      </form>
    </Dialog>
  );
}

export function useCare(ov) {
  return usePoll("care/queue", 5000, ov.ledger.count);
}

export default function Patients({ ov, act, busy, focus, clearFocus, go }) {
  const { data } = useCare(ov);
  const [open, setOpen] = useState(null);
  const [reg, setReg] = useState(false);
  const [q, setQ] = useState("");
  const [bandFilter, setBandFilter] = useState("ALL");

  useEffect(() => {
    if (focus?.id && data?.items?.some((c) => (c.id || c.incident_id) === focus.id)) {
      setOpen(focus.id);
      clearFocus?.();
    }
  }, [focus?.id, data?.items, clearFocus]);

  if (!data) return <Loading lines={6} />;
  const now = data.now;
  const virtualSos = data.items.find((c) => c.virtual);
  const ql = q.trim().toLowerCase();
  const list = data.items.filter((c) => {
    if (bandFilter !== "ALL" && c.triage.band !== bandFilter) return false;
    if (!ql) return true;
    const text = [c.label, c.id, c.incident_id, c.blood_group, ...(c.red_flags || [])].filter(Boolean).join(" ").toLowerCase();
    return text.includes(ql);
  });
  const sel = open && data.items.find((c) => (c.id || c.incident_id) === open);
  const counts = data.items.reduce((m, c) => ((m[c.triage.band] = (m[c.triage.band] || 0) + 1), m), {});

  return (
    <>
      {virtualSos && (
        <div className="cx-alertbox bad">
          <Siren />
          <div className="grow">
            <b>Open SOS unassessed ({virtualSos.incident_id}).</b> Register Room A casualty to record vitals and include them in the triage queue.
          </div>
          <button
            className="btn-danger btn-sm"
            disabled={busy}
            onClick={() => act("care/casualties", { label: "Room A occupant", incident_id: virtualSos.incident_id }, "SOS casualty registered")}
          >
            <ClipboardPlus />
            Register Room A occupant
          </button>
        </div>
      )}

      <div className="cx-grid k4">
        <Stat icon={Users} tone="blue" label="Active casualties" value={data.items.length} note={demo ? "Drill fixtures and drill SOS" : "Registered on this gateway"} />
        <Stat icon={Activity} tone="red" label="Immediate (RED)" value={counts.RED || 0} note="Severity ≥ 6 (prototype rule)" />
        <Stat icon={UserRound} tone="teal" label="Needs assessment" value={counts.UNASSESSED || 0} note="No measured values yet" />
        <Stat icon={HeartPulse} tone="amber" label="Handoffs confirmed" value={data.stats.handoffs_received} note={data.stats.handed_off + " handed off"} />
      </div>

      <Card
        title="Patient registry"
        icon={Users}
        sub="measured vitals, shock index & blood group"
        action={
          <>
            <div className="cx-search" style={{ width: 220 }}>
              <Search />
              <input type="search" placeholder="Search label, flag or blood" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search casualties" />
            </div>
            <button className="btn-primary btn-sm" onClick={() => setReg(true)}>
              <ClipboardPlus />
              Register
            </button>
          </>
        }
        flush
      >
        <div className="cx-chips-wrap" style={{ padding: "4px 16px 10px" }}>
          {[["ALL", "All (" + data.items.length + ")"], ...["RED", "UNASSESSED", "YELLOW", "GREEN"].map((b) => [b, BAND[b].text + " (" + (counts[b] || 0) + ")"])].map(([k, lbl]) => (
            <button key={k} className={"cx-chipbtn" + (bandFilter === k ? " on" : "")} onClick={() => setBandFilter(k)}>{lbl}</button>
          ))}
        </div>

        {list.length ? (
          <div className="cx-scroll">
            <table className="cx-table">
              <thead>
                <tr>
                  <th>Casualty</th>
                  <th>Triage</th>
                  <th className="r">HR</th>
                  <th className="r">SpO₂</th>
                  <th className="r">SBP</th>
                  <th className="r">SI</th>
                  <th>Blood</th>
                  <th>Golden hour</th>
                  <th>Status</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {list.map((c) => {
                  const si = shockIndex(c.vitals);
                  return (
                    <tr key={c.id || c.incident_id}>
                      <td>
                        <b style={{ fontWeight: 500 }}>{c.label}</b>
                        <div className="cx-faint">
                          {c.id || c.incident_id} · {c.source === "drill" ? "drill fixture" : c.source}
                          {c.red_flags?.length ? " · " + c.red_flags.slice(0, 2).map((x) => x.replace(/_/g, " ")).join(", ") : ""}
                        </div>
                      </td>
                      <td><BandBadge band={c.triage.band} /></td>
                      {["heart_rate", "spo2", "systolic_bp"].map((k) => (
                        <td key={k} className={"r cx-vitalcell " + vitalTone(k, c.vitals[k])}>{c.vitals[k] ?? "—"}</td>
                      ))}
                      <td className={"r cx-vitalcell " + (si != null && si >= 1.0 ? "bad" : si != null && si >= 0.8 ? "warn" : "")}>
                        {si == null ? "—" : si.toFixed(2)}
                      </td>
                      <td>{c.blood_group ? <Badge tone="bad">{c.blood_group}</Badge> : <span className="cx-faint">—</span>}</td>
                      <td style={{ minWidth: 145 }}><GoldenBar remaining={c.onset_at + 3600 - now} /></td>
                      <td><Badge tone="muted">{words(c.status)}</Badge></td>
                      <td className="r"><button className="btn-sm" onClick={() => setOpen(c.id || c.incident_id)}>Open</button></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty icon={Users} title={data.items.length ? "No matching casualties" : "No casualties registered"}>
            {data.items.length ? "Clear search or triage filter." : "Register one, or raise an SOS. " + (demo ? "" : "Device mode never invents patients.")}
          </Empty>
        )}
      </Card>
      {sel && <DetailClock c={sel} act={act} busy={busy} now={now} go={go} close={() => setOpen(null)} />}
      {reg && <Register act={act} busy={busy} close={() => setReg(false)} />}
    </>
  );
}

function DetailClock(props) {
  const now = useClock(props.now);
  return <Detail {...props} now={now} />;
}
