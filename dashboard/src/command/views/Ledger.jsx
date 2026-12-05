import { useEffect, useState } from "react";
import { Activity, CheckCircle2, Hash, Link2, ShieldAlert, ShieldCheck, XCircle } from "lucide-react";
import { Badge, Card, Empty, Loading, Row, Stat } from "../ui";
import { api, demo } from "../api";
import { usePoll } from "./usePoll";
import { clock, shortHash, stamp, words } from "../format";

export default function Ledger({ ov, act, busy }) {
  const L = ov.ledger;
  const ev = usePoll("evidence", 5000, L.count).data;
  const [records, setRecords] = useState(null);
  const [error, setError] = useState("");
  const [kind, setKind] = useState("all");
  useEffect(() => {
    let alive = true;
    api("ledger/records")
      .then((r) => alive && (setRecords(r), setError("")))
      .catch((e) => alive && setError(e.message));
    return () => {
      alive = false;
    };
  }, [L.count, L.valid, L.tampered_record_id]);

  // Records arrive newest first: each record's prev_hash must equal the next older record's hash.
  const linked = records?.map((r, i) => (i === records.length - 1 ? null : r.prev_hash === records[i + 1].record_hash));
  const kinds = records ? [...new Set(records.map((r) => r.kind))] : [];
  const shown = records?.map((r, i) => [r, linked[i]]).filter(([r]) => kind === "all" || r.kind === kind) || [];

  return (
    <>
      <div className="cx-grid k4">
        <Stat icon={L.valid ? ShieldCheck : ShieldAlert} tone={L.valid ? "teal" : "red"} label="Chain status" value={L.valid ? "Intact" : "Broken"} note={L.valid ? "Every record hash recomputed" : "Mismatch at record #" + L.tampered_record_id} />
        <Stat icon={Hash} tone="blue" label="Records" value={L.count} note="SHA-256 hash chain" />
        <Stat icon={CheckCircle2} tone="teal" label="Signed samples" value={L.verified} note="HMAC verified at ingest" />
        <Stat icon={XCircle} tone={L.rejected ? "red" : "teal"} label="Rejected" value={L.rejected} note="Bad signatures or replays" />
      </div>

      {ev && (
        <div className="cx-grid k3">
          <Stat icon={XCircle} tone={ev.integrity.replays ? "amber" : "teal"} label="Replays rejected" value={ev.integrity.replays} note="Sequence already processed" />
          <Stat icon={ShieldAlert} tone={ev.integrity.bad_signatures ? "red" : "teal"} label="Bad signatures" value={ev.integrity.bad_signatures} note={ev.integrity.nodes.map((n) => (n.node.endsWith("1") ? "A " : "B ") + n.sig_failures).join(" · ")} />
          <Stat icon={Hash} tone="blue" label="Model provenance" value="None loaded" note="NXP model unavailable · see Connectivity" />
        </div>
      )}

      <div className="cx-grid wide">
        <Card title="Chain head" icon={Link2}>
          <div className={"cx-headhash " + (L.valid ? "ok" : "bad")}>
            {L.valid ? <ShieldCheck /> : <ShieldAlert />}
            <div>
              <small>Current head · SHA-256</small>
              <code>{L.head || "—"}</code>
            </div>
          </div>
          <p className="cx-help" style={{ marginTop: 12 }}>
            Each record stores the previous record's hash. The gateway recomputes every hash from its canonical payload, so changing any stored record breaks the chain from that point. Verification runs on the gateway; the table below also checks that each link matches its neighbour.
          </p>
        </Card>
        <Card title="Tampering demonstration" icon={ShieldAlert} action={<Badge tone={demo ? "demo" : "muted"}>{demo ? "Simulation" : "Simulation only"}</Badge>}>
          <p className="cx-help">Marks the latest signed record as altered inside the verifier so you can see detection. It does not rewrite stored data. Run it again to restore.</p>
          <div className="cx-split" style={{ marginTop: 12 }}>
            <button className={L.tampered_record_id ? "" : "btn-danger"} disabled={!demo || busy} onClick={() => act("ledger/tamper_demo", {}, L.tampered_record_id ? "Verifier restored" : "Tamper simulated · verification now fails")}>
              <ShieldAlert />
              {L.tampered_record_id ? "Restore verifier" : "Simulate tampering"}
            </button>
          </div>
          {!demo && <p className="cx-faint" style={{ marginTop: 8 }}>Open the Simulation to try this without touching device history.</p>}
        </Card>
      </div>

      <Card
        title="Ledger records"
        icon={Hash}
        sub="latest 60"
        action={
          <select aria-label="Record type" value={kind} onChange={(e) => setKind(e.target.value)}>
            <option value="all">All record types</option>
            {kinds.map((k) => (
              <option key={k} value={k}>{words(k)}</option>
            ))}
          </select>
        }
        flush
      >
        {error ? (
          <Empty icon={ShieldAlert} title="Records unavailable">{error}</Empty>
        ) : !records ? (
          <div style={{ padding: 16 }}>
            <Loading lines={5} />
          </div>
        ) : shown.length ? (
          <div className="cx-scroll" style={{ maxHeight: 520 }}>
            <table className="cx-table">
              <thead>
                <tr>
                  <th>#</th>
                  <th>Time</th>
                  <th>Type</th>
                  <th>Source</th>
                  <th>Signature</th>
                  <th>Previous → hash</th>
                  <th className="r">Link</th>
                </tr>
              </thead>
              <tbody>
                {shown.map(([r, ok]) => (
                  <tr key={r.id} className={L.tampered_record_id === r.id ? "bad" : ""}>
                    <td className="mono">{r.id}</td>
                    <td className="tnum" title={stamp(r.ts)}>{clock(r.ts)}</td>
                    <td>{words(r.kind)}</td>
                    <td className="cx-muted">{r.node}</td>
                    <td>{r.sig_ok == null ? <span className="cx-faint">—</span> : r.sig_ok ? <Badge tone="ok">HMAC ok</Badge> : <Badge tone="bad">Rejected</Badge>}</td>
                    <td className="mono cx-muted">
                      {shortHash(r.prev_hash)} → <span style={{ color: "var(--text)" }}>{shortHash(r.record_hash)}</span>
                    </td>
                    <td className="r">{ok == null ? <span className="cx-faint">—</span> : ok ? <CheckCircle2 size={15} color="#34d399" /> : <XCircle size={15} color="#f87171" />}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty icon={Hash} title="No records yet">Signed readings and gateway events are recorded here.</Empty>
        )}
      </Card>

      <Card title="Event history" icon={Activity}>
        {ov.events.length ? (
          <ol className="cx-timeline">
            {ov.events.map((e) => (
              <li key={e.id} className={/sos|fail|bad|replay|tamper/.test(e.kind) ? "alarm" : "done"}>
                <i />
                <span>
                  {words(e.kind)} <span className="cx-faint mono">· {shortHash(e.record_hash)}</span>
                </span>
                <small>{stamp(e.ts)}</small>
              </li>
            ))}
          </ol>
        ) : (
          <Empty icon={Activity} title="No gateway events yet" />
        )}
        <Row label="Record count">{L.count}</Row>
      </Card>
    </>
  );
}
