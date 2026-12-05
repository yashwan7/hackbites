import { useEffect, useState } from "react";
import { Ambulance, BadgeCheck, Check, ClipboardList, Download, Droplet, FileText, History, Hospital, Languages, MapPin, ShieldCheck, Siren, Timer, Truck } from "lucide-react";
import { Badge, Card, Dialog, Empty, Loading, Row, Seg, Source, Stat } from "../ui";
import PatientVoicePanel from "../../lang/PatientVoicePanel";
import StaffReplyPanel from "../../lang/StaffReplyPanel";
import TranslatedReportView from "../../lang/TranslatedReportView";
import { api, apiUrl, demo } from "../api";
import { duration, km, num, reason, shortHash, stamp, words } from "../format";
import { unitState } from "../map/CommandMap";

const STATUS_TONE = { open: "bad", acknowledged: "warn", resolved: "ok" };
const sec = (iso) => Date.parse(iso) / 1000;

function Clock({ from, offset = 0, until }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (until != null) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [until]);
  return <span className="tnum">{duration((until ?? now / 1000 + offset) - from)}</span>;
}

function useReport(id, revision) {
  const [state, setState] = useState({ id: null, report: null, error: "" });
  useEffect(() => {
    if (!id) return;
    let alive = true;
    api("response/incidents/" + id + "/report")
      .then((r) => alive && setState({ id, report: r, error: "" }))
      .catch((e) => alive && setState({ id, report: null, error: e.message }));
    return () => {
      alive = false;
    };
  }, [id, revision]);
  return state.id === id ? state : { report: null, error: "" };
}

function Timeline({ report }) {
  return (
    <ol className="cx-timeline">
      {report.timeline.map((e) => (
        <li key={e.kind + e.timestamp} className={e.kind === "opened" ? "alarm" : "done"}>
          <i />
          <span>{e.label}</span>
          <small>{stamp(e.timestamp)}</small>
        </li>
      ))}
    </ol>
  );
}

function ReportView({ id, revision }) {
  const { report, error } = useReport(id, revision);
  if (error) return <p role="alert" className="cx-help">{error}</p>;
  if (!report) return <Loading lines={4} />;
  const start = sec(report.incident.opened_at);
  const ack = report.timeline.find((e) => e.kind === "acknowledged");
  return (
    <>
      <div className="cx-split">
        <Badge tone={STATUS_TONE[report.incident.status]}>{report.incident.status}</Badge>
        <Badge tone={demo ? "demo" : "ok"}>{demo ? "Simulation record" : "Device record"}</Badge>
        <span className="mono cx-faint">{id}</span>
      </div>
      <Timeline report={report} />
      <div className="cx-rows">
        <Row label="Time to acknowledge">{ack ? duration(sec(ack.timestamp) - start) : "—"}</Row>
        <Row label="Time to resolve">{report.incident.closed_at ? duration(sec(report.incident.closed_at) - start) : "—"}</Row>
        <Row label="Capsule signature">{report.integrity.capsule_signature_valid ? <Badge tone="ok">Verified</Badge> : <Badge tone="bad">Check failed</Badge>}</Row>
        <Row label="Local ledger">{words(report.integrity.ledger_status)}</Row>
        <Row label="Ledger head"><span className="mono">{shortHash(report.integrity.ledger_head_hash)}</span></Row>
      </div>
      <TranslatedReportView incidentId={id} revision={revision} />
      <a className="btn btn-primary tri-lang-noprint" href={apiUrl("response/incidents/" + id + "/report")} download>
        <Download />
        Download JSON report
      </a>
    </>
  );
}

export default function Response({ st, ov, res, act, busy, go }) {
  const [filter, setFilter] = useState("all");
  const [open, setOpen] = useState(null);
  const [confirm, setConfirm] = useState(false);
  const [patientLang, setPatientLang] = useState("kn-IN");
  const [msgRev, setMsgRev] = useState(0);
  const active = st.incidents.find((x) => x.id === st.active_id);
  const room = ov.room;
  const revision = (active?.status || "") + (st.flags || []).join() + st.acknowledged_at;
  const { report } = useReport(active?.id, revision);
  const list = st.incidents.filter((x) => filter === "all" || x.status === filter);
  const counts = { open: 0, acknowledged: 0, resolved: 0 };
  st.incidents.forEach((x) => counts[x.status] != null && counts[x.status]++);
  const offers = (res?.ambulances || []).filter((a) => a.offer);
  const assigned = (res?.ambulances || []).find((a) => a.assigned);
  const er = res?.hospitals.find((h) => h.nearest_emergency);
  const group = room.incident?.blood_group;
  const banks = group && res?.blood_banks.filter((b) => (b.inventory_by_group?.[group] || 0) > 0);

  return (
    <>
      <div className="cx-grid k4">
        <Stat icon={Siren} tone="red" label="Open" value={counts.open} note="Awaiting acknowledgement" />
        <Stat icon={BadgeCheck} tone="amber" label="Acknowledged" value={counts.acknowledged} note="Room check pending" />
        <Stat icon={ShieldCheck} tone="teal" label="Resolved" value={counts.resolved} note="Closed after room check" />
        <Stat icon={History} tone="blue" label="Recorded incidents" value={st.incidents.length} note={demo ? "Simulation history" : "Device history"} />
      </div>

      <div className="cx-grid wide">
        <Card title="Current response" icon={Siren} action={active && <Badge tone={STATUS_TONE[active.status]}>{active.status}</Badge>}>
          {!active ? (
            <Empty icon={ShieldCheck} title="No open SOS on this gateway" action={<button className="btn-danger" onClick={() => act("breathenet/sos", {}, "SOS raised for Room A")} disabled={busy}><Siren />Raise SOS</button>}>
              Raising an SOS opens a local incident with a signed capsule. No external service is contacted.
            </Empty>
          ) : (
            <div className="cx-incident">
              <div className="cx-incident-head">
                <span className="pulse">
                  <Siren />
                </span>
                <div className="grow">
                  <h3>
                    {st.room} · {reason(active.category)}
                  </h3>
                  <p className="cx-muted">
                    Opened {stamp(active.opened_at)}
                    {st.flags?.length > 1 && " · also " + st.flags.slice(1).map((f) => words(f).toLowerCase()).join(", ")}
                  </p>
                </div>
                <div className="cx-bigtimer">
                  <small>{st.acknowledged_at ? "Acknowledged after" : "Waiting for"}</small>
                  <b>
                    <Clock from={sec(active.opened_at)} offset={st.offset} until={st.acknowledged_at ?? undefined} />
                  </b>
                </div>
              </div>
              <div className="cx-split">
                {!st.acknowledged_at ? (
                  <>
                    <button className="btn-primary" disabled={busy} onClick={() => act("response/incidents/" + active.id + "/acknowledge", {}, "Incident acknowledged")}>
                      <Check />
                      Acknowledge
                    </button>
                    {demo && (
                      <button disabled={busy} onClick={() => act("breathenet/rfid-scan", { uid: "B002" }, "Warden badge acknowledged the SOS")}>
                        <BadgeCheck />
                        Simulate staff badge
                      </button>
                    )}
                  </>
                ) : (
                  <button className="btn-primary" disabled={busy} onClick={() => setConfirm(true)}>
                    <ShieldCheck />
                    Resolve after room check
                  </button>
                )}
                <button onClick={() => go("city")}>
                  <MapPin />
                  Open map
                </button>
                <button onClick={() => setOpen(active.id)}>
                  <FileText />
                  Report
                </button>
              </div>
              {report ? <Timeline report={report} /> : <Loading lines={2} />}
              <p className="cx-faint">Location: {room.incident?.fix === "GPS" ? "GPS fix" : "Cached building anchor"} · {num(room.location?.lat, 4)}, {num(room.location?.lng, 4)}</p>
            </div>
          )}
        </Card>

        <Card title="Dispatch support" icon={Ambulance} action={<Source kind="demo_fleet" />}>
          {!active ? (
            <p className="cx-help">Offers, the nearest emergency-capable hospital and blood matching appear here once an SOS is open.</p>
          ) : !res ? (
            <Loading lines={3} />
          ) : (
            <>
              {assigned ? (
                <div className="cx-unit on">
                  <Truck />
                  <div className="grow">
                    <b>{assigned.callsign}</b>
                    <small>Assigned · {km(assigned.distance_km)} · ~{assigned.eta_min_est} min</small>
                  </div>
                  <Badge tone="info">Assigned</Badge>
                </div>
              ) : offers.length ? (
                <>
                  <p className="cx-faint">Dispatch engine offers for this SOS. Assign one unit.</p>
                  {offers.map((u) => (
                    <div key={u.id} className="cx-unit">
                      <Ambulance />
                      <div className="grow">
                        <b>{u.callsign}</b>
                        <small>
                          {u.vehicle_type.split(" (")[0]} · {km(u.distance_km)} · ~{u.eta_min_est} min
                        </small>
                      </div>
                      <button className="btn-sm btn-primary" disabled={busy} onClick={() => act("response/assign", { ambulance_id: u.id }, u.callsign + " assigned")}>
                        Assign
                      </button>
                    </div>
                  ))}
                </>
              ) : (
                <p className="cx-help">No offers are pending. Available units: {(res.ambulances || []).filter((a) => unitState(a) === "available").length}.</p>
              )}
              <div className="cx-rows" style={{ marginTop: 8 }}>
                <Row label="Nearest emergency care" icon={Hospital}>{er ? er.name.split(",")[0] + " · ~" + er.eta_min_est + " min" : "—"}</Row>
                <Row label={group ? "Banks with " + group : "Blood group"} icon={Droplet}>
                  {group ? (banks?.length ? banks.length + " in range" : res.blood_banks[0]?.inventory_by_group ? "No exact match" : "No inventory feed") : "Unknown · scan a resident badge"}
                </Row>
              </div>
              <p className="cx-faint" style={{ marginTop: 8 }}>Simulated fleet and directory. Coordinate real dispatch through local emergency services.</p>
            </>
          )}
        </Card>
      </div>

      <div className="cx-grid k2">
        <Card title="Patient multilingual message" icon={Languages}>
          <PatientVoicePanel
            activeIncidentId={active?.id || null}
            lang={patientLang}
            onLangChange={setPatientLang}
            onMessageSaved={() => setMsgRev((n) => n + 1)}
          />
        </Card>
        <Card title="Staff reply & translation" icon={Languages}>
          <StaffReplyPanel
            activeIncidentId={active?.id || null}
            lang={patientLang}
            onLangChange={setPatientLang}
            refreshSignal={msgRev}
          />
        </Card>
      </div>

      <Card
        title="Incident history"
        icon={ClipboardList}
        action={<Seg label="Filter incidents" value={filter} onChange={setFilter} options={[["all", "All", st.incidents.length], ["open", "Open", counts.open], ["acknowledged", "Acknowledged", counts.acknowledged], ["resolved", "Resolved", counts.resolved]]} />}
        flush
      >
        {list.length ? (
          <div className="cx-scroll">
            <table className="cx-table">
              <thead>
                <tr>
                  <th>Incident</th>
                  <th>Reason</th>
                  <th>Opened</th>
                  <th>Closed</th>
                  <th>Duration</th>
                  <th>Status</th>
                  <th className="r">Report</th>
                </tr>
              </thead>
              <tbody>
                {list.map((x) => (
                  <tr key={x.id}>
                    <td className="mono">{x.id}</td>
                    <td>{reason(x.category)}</td>
                    <td className="tnum">{stamp(x.opened_at)}</td>
                    <td className="tnum">{x.closed_at ? stamp(x.closed_at) : "—"}</td>
                    <td className="tnum">{x.closed_at ? duration(sec(x.closed_at) - sec(x.opened_at)) : <Timer size={13} />}</td>
                    <td>
                      <Badge tone={STATUS_TONE[x.status]}>{x.status}</Badge>
                    </td>
                    <td className="r">
                      <button className="btn-sm" onClick={() => setOpen(x.id)}>
                        <FileText />
                        View
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty icon={ClipboardList} title="No incidents for this filter">Local alerts and staff actions appear here.</Empty>
        )}
      </Card>

      {open && (
        <Dialog title="Incident report" onClose={() => setOpen(null)}>
          <ReportView id={open} revision={revision} />
        </Dialog>
      )}
      {confirm && active && (
        <Dialog title="Confirm the room check" onClose={() => setConfirm(false)}>
          <p className="cx-muted">Resolve this incident only after staff have checked the room and completed their response. The timeline stays in local history.</p>
          <div className="cx-split end">
            <button onClick={() => setConfirm(false)}>Cancel</button>
            <button
              className="btn-primary"
              disabled={busy}
              onClick={async () => {
                setConfirm(false);
                await act("response/incidents/" + active.id + "/resolve", { checked: true }, "Incident resolved after room check");
              }}
            >
              <ShieldCheck />
              Room checked · Resolve
            </button>
          </div>
        </Dialog>
      )}
    </>
  );
}
