import { useRef, useState } from "react";
import { Bot, Database, Send, Sparkles, User } from "lucide-react";
import { Badge, Card, Row, Seg } from "../ui";
import { num, words } from "../format";
import { unitState } from "../map/CommandMap";

const PROMPTS = [
  ["ALL", "Summarize current conditions"],
  ["EMERGENCY", "What is the status of the SOS and dispatch?"],
  ["AIR", "Explain the room air readings"],
  ["CARBON", "How much energy and carbon has been avoided?"],
];

function sourceBadge(src) {
  if (src?.startsWith("ollama")) return <Badge tone="info">Local AI selected sections · facts from gateway</Badge>;
  if (src === "deterministic_local") return <Badge tone="ok">Deterministic summary of gateway facts</Badge>;
  return <Badge tone="muted">{src || "Unknown source"}</Badge>;
}

/** Facts computed in the browser from the same gateway data the views show. Not AI. */
function brief(ov, st, res) {
  const out = [];
  const hz = st.hazard;
  out.push(["Room A", (hz?.startsWith("CRITICAL") ? "Warning: " : "") + words(hz) + (st.score != null ? " · index " + num(st.score, 0) : "")]);
  const inc = st.incidents.find((x) => x.id === st.active_id);
  out.push(["SOS", inc ? words(inc.status) + " · " + inc.id : "None open"]);
  const up = Object.values(st.nodes).filter((n) => n.status === "reporting").length;
  out.push(["Sensor nodes", up + " of 2 reporting"]);
  out.push(["Ledger", ov.ledger.valid ? "Intact · " + ov.ledger.count + " records" : "Verification failed"]);
  if (res) {
    const er = res.hospitals.find((h) => h.nearest_emergency);
    if (er) out.push(["Nearest emergency care", er.name.split(",")[0] + " · ~" + er.eta_min_est + " min (straight line)"]);
    out.push(["Units available", res.ambulances.filter((a) => unitState(a) === "available").length + " of " + res.ambulances.length + " (simulated fleet)"]);
  }
  out.push(["Energy avoided (est.)", num(ov.carbon.kwh_saved * 1000, 2) + " Wh"]);
  return out;
}

export default function Copilot({ ov, st, res, act, busy, lost }) {
  const [domain, setDomain] = useState("ALL");
  const [q, setQ] = useState("");
  const [log, setLog] = useState([]);
  const end = useRef(null);
  const ask = async (question, d = domain) => {
    if (!question.trim()) return;
    const at = Date.now();
    setLog((l) => [...l, { who: "you", text: question, at }]);
    setQ("");
    const r = await act("copilot/ask", { question: question.slice(0, 500), domain: d });
    setLog((l) => [...l, r ? { who: "copilot", text: r.answer, source: r.evaluation_source, at: Date.now() } : { who: "copilot", text: "The gateway could not answer. Check the connection and try again.", source: "error", at: Date.now() }]);
    setTimeout(() => end.current?.scrollIntoView({ behavior: "smooth", block: "end" }), 50);
  };
  return (
    <div className="cx-grid wide">
      <Card title="TRIARCH Copilot" icon={Sparkles} action={<Seg label="Domain" value={domain} onChange={setDomain} options={[["ALL", "All"], ["AIR", "Air"], ["EMERGENCY", "Emergency"], ["CARBON", "Carbon"]]} />}>
        <div className="cx-chat">
          {!log.length && (
            <div className="cx-chat-empty">
              <Bot />
              <b>Ask about the room, the SOS, dispatch or energy.</b>
              <p className="cx-help">Answers are assembled only from facts on this gateway. A local Ollama model, when running, may choose which sections are relevant; it never writes facts. Nothing here is a clinical or dispatch decision.</p>
              <div className="cx-chips-wrap" style={{ justifyContent: "center" }}>
                {PROMPTS.map(([d, p]) => (
                  <button key={p} className="cx-chipbtn" disabled={busy || lost} onClick={() => (setDomain(d), ask(p, d))}>
                    {p}
                  </button>
                ))}
              </div>
            </div>
          )}
          {log.map((m, i) => (
            <div key={i} className={"cx-msg " + m.who}>
              <span className="who">{m.who === "you" ? <User /> : <Bot />}</span>
              <div>
                <p style={{ whiteSpace: "pre-wrap" }}>{m.text}</p>
                {m.who === "copilot" && <div style={{ marginTop: 6 }}>{sourceBadge(m.source)}</div>}
              </div>
            </div>
          ))}
          <div ref={end} />
        </div>
        <form
          className="cx-ask"
          onSubmit={(e) => {
            e.preventDefault();
            ask(q);
          }}
        >
          <input type="text" maxLength={500} placeholder={"Ask about " + (domain === "ALL" ? "anything on this gateway" : words(domain).toLowerCase())} value={q} onChange={(e) => setQ(e.target.value)} aria-label="Question for the copilot" />
          <button className="btn-primary" disabled={busy || lost || !q.trim()}>
            <Send />
            Ask
          </button>
        </form>
        {ov.room.offline && <p className="cx-faint" style={{ marginTop: 8 }}>WAN drill active · answers use the deterministic local path only.</p>}
      </Card>
      <Card title="Live system brief" icon={Database} action={<Badge tone="ok">Computed from gateway data</Badge>}>
        <div className="cx-rows">
          {brief(ov, st, res).map(([k, v]) => (
            <Row key={k} label={k}>{v}</Row>
          ))}
        </div>
        <p className="cx-faint" style={{ marginTop: 10 }}>This brief is arithmetic on current readings, not an AI output.</p>
      </Card>
    </div>
  );
}
