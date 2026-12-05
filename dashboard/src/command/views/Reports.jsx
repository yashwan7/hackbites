import { useEffect, useState } from "react";
import {
  Bot, ClipboardCopy, Cpu, Download, FileText, Globe, ListChecks,
  Printer, ScrollText, ShieldCheck, Sparkles, Volume2,
} from "lucide-react";
import { Badge, Card, Empty, Loading, Row, Seg, useToast } from "../ui";
import { api, apiUrl, demo } from "../api";
import { shortHash, stamp, words } from "../format";
import { usePoll } from "./usePoll";
import TranslatedReportView from "../../lang/TranslatedReportView";
import { LANG_OPTIONS, translateText } from "../../lang/langApi";

const sourceBadge = (s) =>
  s?.startsWith("ollama") ? <Badge tone="info" icon={Bot}>Local AI · {s.slice(7)}</Badge> : <Badge tone="ok">Deterministic</Badge>;

function ShiftBroadcast({ r }) {
  const [lang, setLang] = useState("hi-IN");
  const [translated, setTranslated] = useState(null);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState("");
  const f = r.facts;
  const h = r.headline;

  const baseText =
    r.narrative ||
    `REsq-mesh ${r.kind} report ${r.id}. Incidents: ${h.incidents} total, ${h.open_incidents} open. Casualties: ${h.casualties}. Handoffs: ${h.handoffs} prepared, ${h.handoffs_received} received. Nodes reporting: ${h.nodes_reporting} of 2. Room hazard: ${f.room?.hazard_state || "unknown"}.`;

  const doTranslate = async () => {
    setLoading(true);
    setErr("");
    try {
      const res = await translateText({ text: baseText, targetLanguageCode: lang, sourceLanguageCode: "en-IN" });
      setTranslated(res?.translated_text || baseText);
    } catch (e) {
      setErr(e.message || "Translation unavailable offline");
      setTranslated(null);
    } finally {
      setLoading(false);
    }
  };

  const speak = () => {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(translated || baseText);
    u.lang = lang;
    u.rate = 0.95;
    window.speechSynthesis.speak(u);
  };

  return (
    <section className="tri-lang-noprint" style={{ marginTop: 8, paddingTop: 10, borderTop: "1px solid var(--line)" }}>
      <div className="cx-split">
        <span style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12.5, fontWeight: 600 }}>
          <Globe size={14} style={{ color: "var(--cyan)" }} />Multilingual Responder Broadcast
        </span>
        <span className="grow" />
        <select value={lang} onChange={(e) => { setLang(e.target.value); setTranslated(null); setErr(""); }} aria-label="Broadcast language">
          {LANG_OPTIONS.filter((o) => o.code !== "en-IN").map((o) => (
            <option key={o.code} value={o.code}>{o.native} ({o.name})</option>
          ))}
        </select>
        <button className="btn-sm" disabled={loading} onClick={doTranslate}>
          {loading ? "Translating..." : "Translate"}
        </button>
        <button className="btn-sm" onClick={speak} title="Play browser speech synthesis">
          <Volume2 />Speak
        </button>
      </div>
      {err && <p className="cx-faint" style={{ marginTop: 6, color: "var(--amber)" }}>{err} — verified English summary remains active.</p>}
      {translated && (
        <div className="cx-narrative" style={{ marginTop: 8 }}>
          {translated}
          <div className="cx-faint" style={{ marginTop: 4 }}>Machine translation — verify critical numbers against English facts above.</div>
        </div>
      )}
    </section>
  );
}

function ReportView({ id }) {
  const [r, setR] = useState(null);
  const [err, setErr] = useState("");
  const toast = useToast();
  useEffect(() => {
    let alive = true;
    setR(null);
    api("reports/" + id).then((x) => alive && setR(x)).catch((e) => alive && setErr(e.message));
    return () => { alive = false; };
  }, [id]);
  if (err) return <Empty icon={FileText} title="Report unavailable">{err}</Empty>;
  if (!r) return <Loading lines={6} />;
  const f = r.facts;
  const h = r.headline;

  const copySummary = async () => {
    const lines = [
      `REsq-mesh ${words(r.kind)} Report ${r.id}`,
      `Mode: ${f.mode} | Source: ${r.narrative_source} | Ledger: ${shortHash(r.record_hash)}`,
      r.narrative ? `\nNarrative:\n${r.narrative}` : "",
      `\nIncidents: ${h.incidents} (${h.open_incidents} open)`,
      `Casualties: ${h.casualties} | Handoffs: ${h.handoffs} (${h.handoffs_received} received) | Nodes: ${h.nodes_reporting}/2`,
    ].filter(Boolean).join("\n");
    try {
      await navigator.clipboard.writeText(lines);
      toast("Report summary copied");
    } catch {
      toast("Clipboard unavailable", "bad");
    }
  };

  return (
    <div className="cx-report">
      <div className="cx-split">
        <Badge tone={f.mode === "simulation" ? "demo" : "ok"}>{f.mode === "simulation" ? "Simulation data" : "Device data"}</Badge>
        {sourceBadge(r.narrative_source)}
        <Badge tone="ok" icon={ShieldCheck}>Fact-anchored</Badge>
        <span className="mono cx-faint">ledger {shortHash(r.record_hash)}</span>
        <span className="grow" />
        <button className="btn-sm cx-noprint" onClick={copySummary}><ClipboardCopy />Copy</button>
        <button className="btn-sm cx-noprint" onClick={() => window.print()}><Printer />Print</button>
        <a className="btn btn-sm cx-noprint" href={apiUrl("reports/" + id, "&format=md")} download><Download />MD</a>
        <a className="btn btn-sm cx-noprint" href={apiUrl("reports/" + id)} download><Download />JSON</a>
      </div>

      <section>
        <h4 className="cx-h4">Summary narrative</h4>
        {r.narrative ? (
          <>
            <p className="cx-narrative">{r.narrative}</p>
            <p className="cx-faint">Generated by a local model using ONLY the gateway SQLite facts below. Not a clinical record.</p>
          </>
        ) : (
          <p className="cx-help">No AI narrative ({r.narrative_source.replace("deterministic ", "").replace(/[()]/g, "")}). The deterministic fact sheet below is complete and signed.</p>
        )}
      </section>

      <div className="cx-kpis">
        {[
          ["Incidents", h.incidents, h.open_incidents + " open"],
          ["Casualties", h.casualties, Object.entries(h.by_band).map(([k, v]) => v + " " + k.toLowerCase()).join(" · ") || "none"],
          ["Handoffs", h.handoffs, h.handoffs_received + " received"],
          ["Nodes reporting", h.nodes_reporting + " / 2", "at report time"],
        ].map(([k, v, n]) => (
          <div key={k}>
            <small>{k}</small>
            <b className="tnum">{v}</b>
            <em>{n}</em>
          </div>
        ))}
      </div>

      <section>
        <h4 className="cx-h4">Incidents</h4>
        {f.incidents.length ? f.incidents.map((i) => <Row key={i.id} label={i.id + " · " + words(i.category)}>{words(i.status)} · opened {stamp(i.opened_at)}</Row>) : <p className="cx-faint">None</p>}
      </section>
      <section>
        <h4 className="cx-h4">Casualties and triage · decision support</h4>
        {f.casualties.length ? f.casualties.map((c) => <Row key={c.id} label={c.label}>{c.triage.band} · {c.reasons.slice(0, 2).join(" · ") || "no measured findings"}</Row>) : <p className="cx-faint">None</p>}
      </section>
      <section>
        <h4 className="cx-h4">Connectivity and integrity</h4>
        {f.connectivity.map((n) => (
          <Row key={n.node} label={n.node}>{n.status} · PDR {n.pdr ?? "—"} · RTT {n.rtt_ms ?? "—"} ms</Row>
        ))}
        <Row label="Ledger">{f.integrity.ledger_records} records · {f.integrity.replays} replays · {f.integrity.bad_signatures} bad signatures</Row>
      </section>

      {r.kind === "incident" && r.subject ? (
        <TranslatedReportView incidentId={r.subject} revision={r.id} />
      ) : (
        <ShiftBroadcast r={r} />
      )}
    </div>
  );
}

function BakeoffBenchmark() {
  const { data } = usePoll("bakeoff/results", 30000);
  if (!data) return <Loading lines={4} />;
  return (
    <Card title={data.headline || "Model Bake-Off Evaluation"} icon={Cpu} sub={data.benchmark_dataset} flush>
      <div className="cx-scroll">
        <table className="cx-table">
          <thead>
            <tr>
              <th>Role</th>
              <th>Model</th>
              <th>Params</th>
              <th>Clean runs</th>
              <th>Invented events</th>
              <th>Inversions</th>
              <th>Missing evidence</th>
              <th className="r">Latency</th>
            </tr>
          </thead>
          <tbody>
            {(data.models || []).map((m) => (
              <tr key={m.model}>
                <td><Badge tone={m.invented_events?.startsWith("0.0%") ? "ok" : "warn"}>{m.role}</Badge></td>
                <td>
                  <b>{m.model}</b>
                  <div className="cx-faint">{m.why}</div>
                </td>
                <td>{m.parameters}</td>
                <td className="tnum">{m.clean_runs}</td>
                <td className="tnum">{m.invented_events}</td>
                <td className="tnum">{m.decision_inversions}</td>
                <td className="tnum">{m.missing_evidence}</td>
                <td className="r tnum">{m.latency_ms} ms</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div style={{ padding: "10px 16px" }}>
        <p className="cx-faint">Measured locally against Ollama on disaster telemetry &amp; network-partition fixtures (offline evaluation benchmark; gateway AI reports still default deterministically when no local model responds).</p>
      </div>
    </Card>
  );
}

export default function Reports({ st, ov, act, busy }) {
  const list = usePoll("reports", 8000, ov.ledger.count).data;
  const [tab, setTab] = useState("reports");
  const [kind, setKind] = useState("shift");
  const [incident, setIncident] = useState("");
  const [ai, setAi] = useState(true);
  const [open, setOpen] = useState(null);
  const pick = open || list?.[0]?.id;

  return (
    <>
      <div className="cx-split cx-noprint">
        <Seg label="AI Reports view" value={tab} onChange={setTab} options={[["reports", "Fact-Anchored Reports"], ["bakeoff", "LLM Benchmark Bake-Off"]]} />
      </div>

      {tab === "bakeoff" ? (
        <BakeoffBenchmark />
      ) : (
        <div className="cx-grid wide" style={{ gridTemplateColumns: "minmax(0,1.6fr) minmax(0,1fr)" }}>
          <Card title="Report" icon={ScrollText}>
            {pick ? <ReportView id={pick} /> : <Empty icon={ScrollText} title="No reports yet">Generate a shift or incident report from the panel on the right.</Empty>}
          </Card>
          <div className="cx-stack cx-noprint">
            <Card title="Generate" icon={Sparkles}>
              <Seg label="Report type" value={kind} onChange={setKind} options={[["shift", "Shift handover"], ["incident", "Incident"]]} />
              {kind === "incident" && (
                <select style={{ width: "100%", marginTop: 10 }} value={incident} onChange={(e) => setIncident(e.target.value)} aria-label="Incident">
                  <option value="">Choose an incident</option>
                  {st.incidents.map((i) => (
                    <option key={i.id} value={i.id}>{i.id} · {words(i.category)} · {i.status}</option>
                  ))}
                </select>
              )}
              <label className="cx-check" style={{ marginTop: 10 }}>
                <input type="checkbox" checked={ai} onChange={(e) => setAi(e.target.checked)} /> Add a local-AI narrative (Ollama, if running)
              </label>
              <button
                className="btn-primary"
                style={{ marginTop: 12, width: "100%", justifyContent: "center" }}
                disabled={busy || (kind === "incident" && !incident)}
                onClick={async () => {
                  const r = await act("reports", { kind, incident_id: kind === "incident" ? incident : null, ai }, "Report generated");
                  if (r?.id) setOpen(r.id);
                }}
              >
                <Sparkles />
                Generate report
              </button>
              <p className="cx-faint" style={{ marginTop: 10 }}>
                Facts come from this gateway only{demo ? " (simulation database)" : ""}. AI text is optional, labelled and never required. Every report is hash-chained.
              </p>
            </Card>
            <Card title="Recent reports" icon={ListChecks} flush>
              {list?.length ? (
                <div className="cx-reslist" style={{ maxHeight: 420 }}>
                  {list.map((r) => (
                    <button key={r.id} className={"cx-res" + (r.id === pick ? " sel" : "")} onClick={() => setOpen(r.id)}>
                      <span className="ico" style={{ "--c": r.narrative_source.startsWith("ollama") ? "#38bdf8" : "#2dd4bf" }}><FileText /></span>
                      <span className="txt">
                        <b>{words(r.kind)} report{r.subject ? " · " + r.subject : ""}</b>
                        <small>{stamp(r.created_at)} · {r.narrative_source.startsWith("ollama") ? "AI narrative" : "deterministic"}</small>
                      </span>
                      <span className="av mono cx-faint">{r.id}</span>
                    </button>
                  ))}
                </div>
              ) : (
                <p className="cx-help" style={{ padding: "0 16px 16px" }}>None yet.</p>
              )}
            </Card>
          </div>
        </div>
      )}
    </>
  );
}
