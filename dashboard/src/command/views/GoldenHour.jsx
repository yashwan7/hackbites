import { useEffect, useState } from "react";
import {
  AlertTriangle, CheckCircle2, ClipboardCopy, Download, Eye, FileCheck2,
  Hospital, Hourglass, Printer, Send, ShieldCheck, Timer,
} from "lucide-react";
import { Badge, Card, Dialog, Empty, Loading, Row, Stat, useToast } from "../ui";
import { km, shortHash, stamp, words } from "../format";
import { api, apiUrl } from "../api";
import { useCare } from "./Patients";
import { BandBadge, GoldenBar, VITALS, formatSbar, mmss, shockIndex, useClock } from "./careUi";

function Planner({ c, hospitals, act, busy, now }) {
  const [hid, setHid] = useState(hospitals.find((h) => h.emergency)?.id || hospitals[0]?.id);
  const h = hospitals.find((x) => x.id === hid);
  const left = c.onset_at + 3600 - now;
  const arrive = h ? left - h.eta_min_est * 60 : null;

  const hasVitals = Boolean(c.vitals_at);
  const assessed = c.triage?.band !== "UNASSESSED";
  const hasGroup = Boolean(c.blood_group);
  const isEmergencyEr = Boolean(h?.emergency);

  return (
    <div className="cx-plan">
      <div className="cx-checkgrid">
        <div className={"cx-chk " + (hasVitals ? "ok" : "warn")}>
          {hasVitals ? <CheckCircle2 /> : <AlertTriangle />}
          <span>{hasVitals ? "Measured vitals locked" : "Vitals not recorded yet"}</span>
        </div>
        <div className={"cx-chk " + (assessed ? "ok" : "warn")}>
          {assessed ? <CheckCircle2 /> : <AlertTriangle />}
          <span>{assessed ? "Triage " + c.triage.band : "Unassessed priority"}</span>
        </div>
        <div className={"cx-chk " + (hasGroup ? "ok" : "warn")}>
          {hasGroup ? <CheckCircle2 /> : <AlertTriangle />}
          <span>{hasGroup ? "Blood " + c.blood_group : "Blood unknown (O− plan)"}</span>
        </div>
        <div className={"cx-chk " + (isEmergencyEr ? "ok" : "warn")}>
          {isEmergencyEr ? <ShieldCheck /> : <AlertTriangle />}
          <span>{isEmergencyEr ? "Emergency ER verified" : "Non-ER destination"}</span>
        </div>
      </div>

      <label>
        Destination
        <select value={hid} onChange={(e) => setHid(e.target.value)}>
          {hospitals.map((x) => (
            <option key={x.id} value={x.id}>
              {x.name.split(",")[0]} · {km(x.distance_km)} · ~{x.eta_min_est} min{x.emergency ? " · emergency" : ""}
            </option>
          ))}
        </select>
      </label>
      {h && (
        <p className={"cx-help " + (arrive < 0 ? "over" : "")}>
          Arrives with <b className="tnum">{arrive < 0 ? "golden hour already elapsed (" + mmss(-arrive) + " over)" : mmss(arrive) + " of the golden hour left"}</b> (straight-line estimate).
        </p>
      )}
      <button className="btn-primary" disabled={busy || !hid} onClick={() => act("care/casualties/" + c.id + "/handoff", { hospital_id: hid }, "Handoff packet prepared and hash-chained")}>
        <Send />
        Prepare handoff packet
      </button>
    </div>
  );
}

function PacketDialog({ c, hid, onClose, act, busy }) {
  const [pkt, setPkt] = useState(null);
  const toast = useToast();
  useEffect(() => {
    let alive = true;
    api("care/handoffs/" + hid).then((d) => alive && setPkt(d)).catch(() => alive && setPkt(null));
    return () => { alive = false; };
  }, [hid]);

  const h = c.handoff;
  const data = pkt || h.packet;
  const vit = data?.vitals?.values || c.vitals || {};
  const si = shockIndex(vit);
  const sbar = formatSbar(c, data?.golden_hour?.remaining_s, h.hospital_name);

  return (
    <Dialog title={"ATMIST / SBAR Packet · " + h.id} onClose={onClose}>
      <div className="cx-split">
        <BandBadge band={data?.triage?.band || c.triage.band} />
        <Badge tone={data?.mode === "simulation" ? "demo" : "ok"}>{words(data?.mode || "device")}</Badge>
        {h.received_at ? <Badge tone="ok">Receipt confirmed {stamp(h.received_at)}</Badge> : <Badge tone="warn">Awaiting receipt</Badge>}
      </div>

      <div className="cx-rows">
        <Row label="Casualty">{c.label}</Row>
        <Row label="Destination">{h.hospital_name}</Row>
        <Row label="Elapsed at handoff">{mmss(data?.golden_hour?.elapsed_s || 0)}</Row>
        <Row label="Blood group">{data?.casualty?.blood_group || c.blood_group || "Unknown"}</Row>
        <Row label="Red flags">{(data?.casualty?.red_flags || []).map((f) => f.replace(/_/g, " ")).join(", ") || "None"}</Row>
        {VITALS.map(([k, lbl, unit]) => (
          <Row key={k} label={lbl}>{vit[k] == null ? "Not measured" : vit[k] + " " + unit}</Row>
        ))}
        {si != null && <Row label="Shock index">{si.toFixed(2)}</Row>}
        <Row label="Ledger hash"><span className="mono">{shortHash(h.record_hash)}</span></Row>
      </div>

      <pre className="cx-pre">{sbar}</pre>

      <div className="cx-split">
        <button
          className="btn-sm"
          onClick={async () => {
            try { await navigator.clipboard.writeText(sbar); toast("SBAR handoff copied"); } catch { toast("Copy failed", "bad"); }
          }}
        >
          <ClipboardCopy />Copy SBAR
        </button>
        <button className="btn-sm" onClick={() => window.print()}><Printer />Print</button>
        <a className="btn btn-sm" href={apiUrl("care/handoffs/" + h.id)} download><Download />JSON</a>
        <span className="grow" />
        {!h.received_at && (
          <button className="btn-primary btn-sm" disabled={busy} onClick={() => act("care/handoffs/" + h.id + "/received", {}, "Receipt confirmed")}>
            <CheckCircle2 />Confirm received
          </button>
        )}
      </div>
      <p className="cx-faint">{data?.notice}</p>
    </Dialog>
  );
}

export default function GoldenHour({ ov, act, busy, focus, clearFocus }) {
  const { data } = useCare(ov);
  const now = useClock(data?.now ?? 0);
  const [inspect, setInspect] = useState(null);
  const [focusedId, setFocusedId] = useState(null);

  useEffect(() => {
    if (focus?.id) {
      setFocusedId(focus.id);
      clearFocus?.();
    }
  }, [focus?.id, clearFocus]);

  if (!data) return <Loading lines={6} />;
  const waiting = data.items
    .filter((c) => c.id && c.status !== "handed_off")
    .sort((a, b) => (b.id === focusedId) - (a.id === focusedId) || a.onset_at - b.onset_at);
  const handed = data.items.filter((c) => c.handoff);
  const within = waiting.filter((c) => c.onset_at + 3600 - now > 0).length;
  const inspected = inspect && handed.find((c) => c.handoff.id === inspect);

  return (
    <>
      <div className="cx-grid k4">
        <Stat icon={Hourglass} tone="teal" label="Within golden hour" value={within} unit={"/ " + waiting.length} note="Awaiting handoff" />
        <Stat icon={Timer} tone="red" label="Past golden hour" value={waiting.length - within} note="Elapsed since onset" />
        <Stat icon={Send} tone="blue" label="Packets prepared" value={data.stats.recent_handoffs.length} note="Signed into the ledger" />
        <Stat icon={CheckCircle2} tone="amber" label="Receipt confirmed" value={data.stats.handoffs_received} note="Confirmed by staff" />
      </div>

      <div className="cx-grid k2">
        {waiting.length ? (
          waiting.map((c) => (
            <Card
              key={c.id}
              title={c.label}
              icon={Hourglass}
              action={
                <div className="cx-split">
                  {c.id === focusedId && <Badge tone="info">Selected</Badge>}
                  <BandBadge band={c.triage.band} />
                </div>
              }
            >
              <GoldenBar remaining={c.onset_at + 3600 - now} />
              <div className="cx-rows" style={{ margin: "8px 0" }}>
                <Row label="Onset">{stamp(c.onset_at)}</Row>
                <Row label="Blood group">{c.blood_group ? <Badge tone="bad">{c.blood_group}</Badge> : "Unknown"}</Row>
                <Row label="Key findings">{c.triage.reasons.slice(0, 2).map((r) => r.text).join(" · ") || "—"}</Row>
              </div>
              <Planner c={c} hospitals={data.hospitals} act={act} busy={busy} now={now} />
            </Card>
          ))
        ) : (
          <Card title="Awaiting handoff" icon={Hourglass}>
            <Empty icon={Hourglass} title="Nobody is waiting">Registered casualties appear here with their golden-hour clock.</Empty>
          </Card>
        )}
      </div>

      <Card title="Handoff packets" icon={FileCheck2} sub="hash-chained ATMIST / SBAR packets" flush>
        {handed.length ? (
          <div className="cx-scroll">
            <table className="cx-table">
              <thead>
                <tr>
                  <th>Casualty</th>
                  <th>Destination</th>
                  <th>Prepared</th>
                  <th>Elapsed at handoff</th>
                  <th>Ledger</th>
                  <th>Received</th>
                  <th className="r">Packet</th>
                </tr>
              </thead>
              <tbody>
                {handed.map((c) => {
                  const h = c.handoff;
                  return (
                    <tr key={h.id}>
                      <td>{c.label}</td>
                      <td>
                        <Hospital size={13} style={{ verticalAlign: -2 }} /> {h.hospital_name.split(",")[0]}
                      </td>
                      <td className="tnum">{stamp(h.prepared_at)}</td>
                      <td className="tnum">{mmss(h.packet.golden_hour.elapsed_s)}</td>
                      <td className="mono cx-muted">{shortHash(h.record_hash)}</td>
                      <td>
                        {h.received_at ? (
                          <Badge tone="ok">{stamp(h.received_at)}</Badge>
                        ) : (
                          <button className="btn-sm" disabled={busy} onClick={() => act("care/handoffs/" + h.id + "/received", {}, "Receipt confirmed")}>
                            Confirm received
                          </button>
                        )}
                      </td>
                      <td className="r">
                        <div className="cx-split end">
                          <button className="btn-sm" onClick={() => setInspect(h.id)}><Eye />Inspect</button>
                          <a className="btn btn-sm" href={apiUrl("care/handoffs/" + h.id)} download>
                            <Download />
                            JSON
                          </a>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty icon={FileCheck2} title="No handoff packets yet">A packet records the casualty summary, triage reasons, golden-hour time and destination, signed into the ledger. It is not sent anywhere by this system.</Empty>
        )}
      </Card>
      {inspected && <PacketDialog c={inspected} hid={inspected.handoff.id} onClose={() => setInspect(null)} act={act} busy={busy} />}
    </>
  );
}
