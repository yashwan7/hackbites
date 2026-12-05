import { useEffect, useRef, useState } from "react";
import {
  X,
  Sparkles,
  Send,
  Leaf,
  Zap,
  Wallet,
  ShieldCheck,
  Download,
} from "lucide-react";
import { resources } from "./CityMap";
import { fmt, words, Panel, Metric, Row, Pill, when } from "./ui";

const SAMPLE_INCIDENT_FIXTURE = {
  schema_version: 1,
  incident: {
    id: "SOS-example",
    status: "resolved",
    opened_at: "2026-12-03T09:00:00Z",
    closed_at: "2026-12-03T09:02:00Z",
    category: "smoke",
  },
  timeline: [
    {
      timestamp: "2026-12-03T09:00:00Z",
      kind: "opened",
      label: "Smoke SOS opened",
    },
    {
      timestamp: "2026-12-03T09:00:30Z",
      kind: "unit_assigned",
      label: "Demo ambulance assigned",
    },
    {
      timestamp: "2026-12-03T09:01:00Z",
      kind: "acknowledged",
      label: "Warden acknowledged",
    },
    {
      timestamp: "2026-12-03T09:02:00Z",
      kind: "resolved",
      label: "Alarm cleared",
    },
  ],
  integrity: {
    capsule_signature_valid: true,
    ledger_status: "verified",
    ledger_head_hash: null,
  },
};

function stamp(iso) {
  return iso ? iso.replace("T", " ").replace("Z", " UTC") : "—";
}

function saveReportFile(id, body) {
  const url = URL.createObjectURL(
    new Blob([body], { type: "application/json" }),
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = "triarch-incident-" + id + ".json";
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function IncidentHistory({ demo, revision }) {
  const [rows, setRows] = useState(null),
    [listError, setListError] = useState(""),
    [apiMissing, setApiMissing] = useState(false),
    [sampleMode, setSampleMode] = useState(false),
    [selected, setSelected] = useState(""),
    [report, setReport] = useState(null),
    [phase, setPhase] = useState("idle"),
    [downloading, setDownloading] = useState(false);
  const listTicket = useRef(0),
    reportTicket = useRef(0),
    selectedRef = useRef("");
  selectedRef.current = selected;

  useEffect(() => {
    if (!demo) {
      setRows(null);
      setListError("");
      setApiMissing(false);
      setSampleMode(false);
      setSelected("");
      setReport(null);
      setPhase("idle");
      return;
    }
    if (sampleMode) return;
    let stop = false;
    const load = async () => {
      const ticket = ++listTicket.current;
      try {
        const response = await fetch("/api/response/incidents?demo=1", {
          signal: AbortSignal.timeout(8000),
        });
        if (stop || ticket !== listTicket.current) return;
        if (response.status === 404) {
          setRows(null);
          setApiMissing(true);
          setListError(
            "Incident archive endpoint is unavailable on this gateway build.",
          );
          return;
        }
        if (!response.ok) throw Error("Gateway error " + response.status);
        const data = await response.json();
        if (stop || ticket !== listTicket.current) return;
        const nextRows = Array.isArray(data) ? data : [];
        setRows(nextRows);
        setApiMissing(false);
        setListError("");
        if (
          selectedRef.current &&
          !nextRows.some((item) => item.id === selectedRef.current)
        ) {
          setSelected("");
          setReport(null);
          setPhase("idle");
        }
      } catch {
        if (stop || ticket !== listTicket.current) return;
        setApiMissing(false);
        setListError("Could not load drill history from the local gateway.");
      }
    };
    load();
    const timer = setInterval(load, 5000);
    return () => {
      stop = true;
      clearInterval(timer);
    };
  }, [demo, revision, sampleMode]);

  useEffect(() => {
    if (!demo || !selected) {
      setReport(null);
      setPhase("idle");
      return;
    }
    if (sampleMode) {
      if (selected === SAMPLE_INCIDENT_FIXTURE.incident.id) {
        setReport(SAMPLE_INCIDENT_FIXTURE);
        setPhase("ready");
      } else {
        setReport(null);
        setPhase("missing");
      }
      return;
    }
    let stop = false;
    const targetId = selected;
    const ticket = ++reportTicket.current;
    setPhase("loading");
    setReport(null);
    (async () => {
      try {
        const response = await fetch(
          "/api/response/incidents/" +
            encodeURIComponent(targetId) +
            "/report?demo=1",
          { signal: AbortSignal.timeout(8000) },
        );
        if (
          stop ||
          ticket !== reportTicket.current ||
          targetId !== selectedRef.current
        )
          return;
        if (response.status === 404) {
          setPhase("missing");
          return;
        }
        if (!response.ok) throw Error();
        const data = await response.json();
        if (
          stop ||
          ticket !== reportTicket.current ||
          targetId !== selectedRef.current
        )
          return;
        setReport(data);
        setPhase("ready");
      } catch {
        if (
          stop ||
          ticket !== reportTicket.current ||
          targetId !== selectedRef.current
        )
          return;
        setPhase("failed");
      }
    })();
    return () => {
      stop = true;
    };
  }, [demo, selected, revision, sampleMode]);

  async function downloadReport() {
    if (!selected || downloading) return;
    if (sampleMode) {
      const payload = JSON.stringify(SAMPLE_INCIDENT_FIXTURE, null, 2);
      saveReportFile(SAMPLE_INCIDENT_FIXTURE.incident.id, payload);
      return;
    }
    const targetId = selected;
    const ticket = ++reportTicket.current;
    setDownloading(true);
    try {
      const response = await fetch(
        "/api/response/incidents/" +
          encodeURIComponent(targetId) +
          "/report?demo=1",
        { signal: AbortSignal.timeout(8000) },
      );
      if (targetId !== selectedRef.current || ticket !== reportTicket.current)
        return;
      if (response.status === 404) {
        setReport(null);
        setPhase("missing");
        return;
      }
      if (!response.ok) throw Error();
      const body = await response.text();
      const parsed = JSON.parse(body);
      if (targetId !== selectedRef.current || ticket !== reportTicket.current)
        return;
      setReport(parsed);
      setPhase("ready");
      saveReportFile(parsed.incident.id, body);
    } catch {
      if (targetId === selectedRef.current && ticket === reportTicket.current)
        setPhase("failed");
    } finally {
      setDownloading(false);
    }
  }

  function previewSample() {
    setSampleMode(true);
    setListError("");
    setApiMissing(false);
    setRows([SAMPLE_INCIDENT_FIXTURE.incident]);
    setSelected(SAMPLE_INCIDENT_FIXTURE.incident.id);
    setReport(SAMPLE_INCIDENT_FIXTURE);
    setPhase("ready");
  }

  function exitSample() {
    setSampleMode(false);
    setRows(null);
    setSelected("");
    setReport(null);
    setPhase("idle");
  }

  const integrity = report?.integrity;
  return (
    <Panel
      title="Drill history"
      action={
        demo ? (
          <div className="actions">
            {sampleMode && <Pill tone="amber">Sample fixture</Pill>}
            <button
              className="small"
              disabled={!selected || downloading || phase === "loading"}
              onClick={downloadReport}
            >
              <Download />
              {downloading ? "Downloading…" : "Download JSON"}
            </button>
          </div>
        ) : (
          <Pill tone="amber">Simulation</Pill>
        )
      }
    >
      {!demo && (
        <p>
          Drill history and report download run in the simulation. Switch the
          workspace to demo mode.
        </p>
      )}
      {demo && rows === null && !listError && <p>Loading drill history…</p>}
      {listError && (
        <div role="status" className="drillStatus">
          <p>{listError}</p>
          {apiMissing && !sampleMode && (
            <button className="small" onClick={previewSample}>
              Preview contract sample
            </button>
          )}
        </div>
      )}
      {sampleMode && (
        <div className="drillStatus">
          <p>Showing fictional contract fixture (schema version 1).</p>
          <button className="small" onClick={exitSample}>
            Retry gateway
          </button>
        </div>
      )}
      {demo && rows && !rows.length && (
        <p>
          No recorded drills. Raise an SOS or run a smoke drill. Drills closed
          before this archive are not listed.
        </p>
      )}
      {!!rows?.length && (
        <div className="drillList">
          {rows.map((item) => (
            <button
              key={item.id}
              className={selected === item.id ? "selected" : ""}
              aria-pressed={selected === item.id}
              onClick={() => setSelected(item.id)}
            >
              <span>
                <Pill
                  tone={
                    item.status === "resolved"
                      ? "green"
                      : item.status === "acknowledged"
                        ? "amber"
                        : "red"
                  }
                >
                  {words(item.status)}
                </Pill>
                {words(item.category)}
                <small className="drillId">{item.id}</small>
              </span>
              <small>{stamp(item.opened_at)}</small>
            </button>
          ))}
        </div>
      )}
      {demo && !selected && rows?.length > 0 && (
        <p>Select a drill to read its timeline and download the report.</p>
      )}
      {phase === "loading" && <p>Loading report…</p>}
      {phase === "missing" && (
        <p>
          No report for this drill. Drills closed before the archive upgrade
          are outside it.
        </p>
      )}
      {phase === "failed" && (
        <p role="status">
          The gateway did not return this report. Try the download again.
        </p>
      )}
      {phase === "ready" && report && (
        <>
          <Row label="Incident" value={report.incident.id} />
          <Row label="Category" value={words(report.incident.category)} />
          <Row label="Status" value={words(report.incident.status)} />
          <Row label="Opened" value={stamp(report.incident.opened_at)} />
          <Row label="Closed" value={stamp(report.incident.closed_at)} />
          {integrity?.ledger_status === "mismatch" && (
            <div role="status" className="banner">
              Ledger mismatch. This export does not match the local ledger.
            </div>
          )}
          {integrity?.ledger_status === "unavailable" && (
            <p role="status">Ledger check unavailable at export time.</p>
          )}
          {integrity?.ledger_status === "verified" && (
            <div className="drillBadges">
              <Pill tone="green">Ledger verified</Pill>
              {integrity.capsule_signature_valid && (
                <Pill tone="green">SOS signature verified</Pill>
              )}
            </div>
          )}
          {integrity && !integrity.capsule_signature_valid && (
            <div role="status" className="banner">
              SOS capsule signature did not verify.
            </div>
          )}
          <h3>Timeline</h3>
          {report.timeline?.length ? (
            report.timeline.map((event, index) => (
              <Row
                key={event.kind + event.timestamp + index}
                label={event.label}
                value={stamp(event.timestamp)}
              />
            ))
          ) : (
            <p>No timeline events recorded.</p>
          )}
          {integrity?.ledger_head_hash && (
            <>
              <h3>Ledger head</h3>
              <code>{integrity.ledger_head_hash}</code>
            </>
          )}
          <p>
            {sampleMode
              ? "The downloaded file is the fictional contract sample."
              : "The downloaded file is the gateway report for this simulated drill."}
          </p>
        </>
      )}
    </Panel>
  );
}

export function Response(props) {
  const { d, act, Badge, demo } = props,
    inc = d.room.incident,
    { banks, hospitals, shops } = resources(d),
    [section, set] = useState("Hospitals");
  const hours = inc?.capsule.time_to_help,
    assigned = inc && d.dispatch.active_emergency.assigned_ambulance_id,
    revision = [
      inc?.capsule?.patient_id || "",
      inc?.capsule?.sequence_id || "",
      inc?.ack_at || "",
      assigned || "",
      d.room?.closed_id || "",
      String(d.ledger?.valid ?? ""),
      d.ledger?.head || "",
    ].join("|");
  return (
    <div className="two">
      <Panel
        title="Priority queue"
        action={<Pill tone="amber">Local only</Pill>}
      >
        {!d.queue.length && (
          <p>
            No active cases. Raise an SOS or run a smoke drill to test the
            response flow.
          </p>
        )}
        {d.queue.map((p) => (
          <Row
            key={p.id}
            label={
              <>
                <Pill tone={p.color === "RED" ? "red" : "amber"}>
                  {p.color}
                </Pill>
                {p.name}
              </>
            }
            value={p.priority}
          />
        ))}
        <p>
          Priority uses severity, time sensitivity and estimated time to help. A
          room SOS carries a red flag. No patient vitals are inferred.
        </p>
        {inc && (
          <>
            <Row label="Position source" value={words(inc.fix)} />
            <Row
              label="Badge group · unconfirmed"
              value={inc.blood_group || "Unknown"}
            />
            <Row
              label="Reported allergies"
              value={inc.allergies || "Unknown"}
            />
            <label>
              Time to help
              <select
                value={hours}
                onChange={(e) =>
                  act("response/delay", { hours: +e.target.value })
                }
              >
                <option value="0.5">30 minutes</option>
                <option value="2">2 hours</option>
                <option value="24">24 hours</option>
              </select>
            </label>
            <h3>
              {hours <= 0.5
                ? "Acute response"
                : hours >= 24
                  ? "Prolonged delay"
                  : "Coordinated transfer"}
            </h3>
            <p>
              Follow the site emergency plan. Contact emergency services from
              safety and confirm who needs help.{" "}
              {hours <= 0.5
                ? "Prepare a location and handover summary."
                : hours >= 24
                  ? "Arrange ongoing professional support and reassess transport options."
                  : "Confirm the receiving facility and transport arrangements."}
            </p>
            <Pill>Deterministic local rules</Pill>
          </>
        )}
      </Panel>
      <Panel title="Simulated dispatch">
        {!inc ? (
          <p>Units appear here when a room SOS opens.</p>
        ) : assigned ? (
          <Row label="Assigned unit" value={assigned} />
        ) : (
          d.dispatch.active_offers.map((o) => (
            <Row
              key={o.offer_id}
              label={o.callsign + " · " + o.eta_mins + " min"}
              value={
                <button
                  onClick={() =>
                    act("response/assign", { ambulance_id: o.ambulance_id })
                  }
                >
                  Assign
                </button>
              }
            />
          ))
        )}
        <p>
          Travel times are estimates. Assigning a demo unit makes no external
          call.
        </p>
        <h3>Badge and acknowledgement</h3>
        <Badge {...props} />
      </Panel>
      <section className="wide">
        <IncidentHistory demo={demo} revision={revision} />
      </section>
      <section className="wide">
        <Panel
          title="Medical resources"
          action={<Pill tone="amber">Sample inventory</Pill>}
        >
          <div className="actions">
            {["Hospitals", "Blood banks", "Pharmacies"].map((t) => (
              <button
                key={t}
                className={section === t ? "selected" : ""}
                onClick={() => set(t)}
              >
                {t}
              </button>
            ))}
          </div>
          {section === "Hospitals" && (
            <>
              {hospitals.map((h) => (
                <Row
                  key={h.name}
                  label={h.name}
                  value={h.icu_available + " ICU beds · " + h.eta_mins + " min"}
                />
              ))}
              <h3>{d.capacity.facility_name}</h3>
              {d.capacity.bed_units.map((b) => (
                <Row
                  key={b.unit_id}
                  label={b.unit_name}
                  value={b.total_beds - b.occupied_beds + " beds free"}
                />
              ))}
            </>
          )}
          {section === "Blood banks" && (
            <>
              <p>
                {inc?.blood_group
                  ? "Showing released sample units with badge group " +
                    inc.blood_group +
                    ". A clinical team must independently confirm blood type and compatibility."
                  : "Showing all listed units. Tap a resident badge during an incident to filter by group."}
              </p>
              {banks.map((b) => (
                <Row key={b.name} label={b.name} value={b.units + " units"} />
              ))}
            </>
          )}
          {section === "Pharmacies" &&
            shops.map((p) => (
              <Row key={p.name} label={p.short_name} value={p.stock} />
            ))}
        </Panel>
      </section>
    </div>
  );
}
export function Carbon({ d, act }) {
  const c = d.carbon,
    w = d.wallet,
    run = d.runs.find((r) => !r.stop),
    [receipt, set] = useState(null);
  async function submit(e) {
    e.preventDefault();
    const body = Object.fromEntries(new FormData(e.currentTarget));
    const r = await act("carbon/sale", { ...body, credits: +body.credits });
    if (r) set(r);
  }
  return (
    <>
      <div className="metrics">
        <Metric
          icon={Zap}
          label="Baseline load"
          value={fmt(c.baseline_power_w, 1)}
          suffix=" W"
          note={c.baseline_source}
        />
        <Metric
          icon={Zap}
          label="Current load"
          value={fmt(c.power_w, 1)}
          suffix=" W"
          note={
            fmt(c.power_w == null ? null : c.power_w / 1000, 4) +
            " kWh per hour"
          }
        />
        <Metric
          icon={Leaf}
          label="Energy saved"
          value={fmt(c.kwh_saved, 5)}
          suffix=" kWh"
          note={fmt(c.kwh_used, 5) + " kWh used"}
        />
        <Metric
          icon={Leaf}
          label="Avoided emissions"
          value={fmt(c.co2_avoided_kg, 6)}
          suffix=" kg"
          note="Estimated CO₂e"
        />
      </div>
      <div className="two">
        <Panel title="Demo credit wallet" action={<Wallet />}>
          <strong className="big">{fmt(w.available, 6)}</strong>
          <p>Building balance · ₹{fmt(w.inr_value)} illustrative value</p>
          <div className="split" />
          <Row label="Building · 70% earned" value={fmt(w.user_70_pct, 6)} />
          <Row
            label="Resilience fund · 30%"
            value={fmt(w.resilience_30_pct, 6)}
          />
          <p>
            {w.credits_per_kg} demo credits per kg avoided at ₹{w.price} each.
            These are internal points with no cash value or CCTS certification.
          </p>
        </Panel>
        <Panel title="Sale & retirement simulator">
          <form onSubmit={submit}>
            <label>
              Action
              <select name="action">
                <option value="SELL">Record demo sale</option>
                <option value="RETIRE">Retire demo credits</option>
              </select>
            </label>
            <label>
              Buyer or retirement purpose
              <input
                required
                name="buyer"
                maxLength="100"
                placeholder="Institution or project"
              />
            </label>
            <label>
              Credits
              <input
                required
                name="credits"
                type="number"
                step="any"
                min="0.000000001"
                max={w.available}
                placeholder="0.001"
              />
            </label>
            <button
              className="primary"
              disabled={!w.available || !d.ledger.valid}
            >
              Record transaction
            </button>
          </form>
          {receipt && (
            <p role="status">
              {receipt.status} · ₹{fmt(receipt.inr_value)}
              <code>{receipt.record_hash}</code>
            </p>
          )}
        </Panel>
        <Panel title="Compare energy runs">
          <div className="actions">
            {run ? (
              <button onClick={() => act("runs/stop", {})}>
                Stop {run.mode} run
              </button>
            ) : (
              ["baseline", "optimized"].map((mode) => (
                <button key={mode} onClick={() => act("runs/start", { mode })}>
                  Start {mode}
                </button>
              ))
            )}
          </div>
          {d.runs.map((r) => (
            <Row
              key={r.id}
              label={
                words(r.mode) + " · " + (r.stop ? "complete" : "recording")
              }
              value={fmt(r.mean_w, 2) + " W"}
            />
          ))}
          <p>
            The last completed baseline replaces the configured load. Baseline
            samples earn no credits. Savings use the project assumption of{" "}
            {c.factor} kg CO₂e/kWh ({c.factor_id}).
          </p>
        </Panel>
        <Panel title="Transaction receipts">
          {!w.transactions.length && (
            <p>
              Sales and retirements appear here with their SHA-256 receipts.
            </p>
          )}
          {w.transactions.map((t) => (
            <details key={t.id}>
              <summary>
                {t.status} · {t.counterparty} · {fmt(t.credits_amount, 6)}
              </summary>
              <code>{t.record_hash}</code>
            </details>
          ))}
        </Panel>
      </div>
    </>
  );
}
export function Trust({ d, act, demo }) {
  const l = d.ledger,
    [records, set] = useState([]),
    [result, msg] = useState("");
  async function verify() {
    const r = await fetch("/api/ledger/verify?demo=" + Number(demo)).then((x) =>
      x.json(),
    );
    msg(
      r.valid
        ? "All " + r.count + " records verified."
        : "Mismatch at record " + r.tampered_record_id,
    );
    set(
      await fetch("/api/ledger/records?demo=" + Number(demo)).then((x) =>
        x.json(),
      ),
    );
  }
  return (
    <div className="two">
      <Panel
        title="Ledger integrity"
        action={
          <Pill tone={l.valid ? "green" : "red"}>
            {l.valid ? "Intact" : "Mismatch · " + l.tampered_record_id}
          </Pill>
        }
      >
        <Row label="Chained records" value={l.count} />
        <Row label="Verified signatures" value={l.verified} />
        <Row label="Rejected signatures" value={l.rejected} />
        <p>SHA-256 chain head</p>
        <code>{l.head}</code>
        <div className="actions">
          <button
            onClick={() =>
              verify().catch(() => msg("Verification unavailable"))
            }
          >
            <ShieldCheck />
            Verify full chain
          </button>
          <button
            disabled={!l.count}
            onClick={async () => {
              msg("");
              set([]);
              await act("ledger/tamper_demo", {});
            }}
          >
            {l.simulation ? "End tamper demo" : "Simulate 1-bit change"}
          </button>
        </div>
        <p role="status">{result}</p>
        <p>
          The tamper demo flips a bit in a verification copy. Stored records
          remain intact.
        </p>
        {records.slice(0, 5).map((r) => (
          <details key={r.id}>
            <summary>
              #{r.id} · {r.kind}
            </summary>
            Previous<code>{r.prev_hash}</code>Record<code>{r.record_hash}</code>
          </details>
        ))}
      </Panel>
      <Panel title="Mesh & synchronisation">
        {d.devices.map((n) => (
          <Row
            key={n.node}
            label={n.node}
            value={n.status + " · seq " + (n.last_seq ?? "—")}
          />
        ))}
        {demo && (
          <button
            onClick={() =>
              act(
                "demo/reconnect",
                {},
                "Replayed eight signed samples and rejected one duplicate. See the sync timeline.",
              )
            }
          >
            Replay buffered samples
          </button>
        )}{" "}
        <button
          onClick={() => act("resilience/toggle", { offline: !d.room.offline })}
        >
          {d.room.offline ? "End WAN loss drill" : "Simulate WAN loss"}
        </button>
        <p>
          WAN loss forces the local rule fallback. The map and database always
          run locally. This switch does not change your network settings.
        </p>
        {d.events.map((e) => (
          <Row
            key={e.id}
            label={
              words(e.kind) +
              (e.detail
                ? " · " +
                  JSON.parse(e.detail).accepted +
                  " accepted, " +
                  JSON.parse(e.detail).rejected +
                  " rejected"
                : "")
            }
            value={when(e.ts)}
          />
        ))}
      </Panel>
    </div>
  );
}
export function Copilot({ act, close, busy, demo }) {
  const [answer, set] = useState(null),
    [q, ask] = useState("What is the room status?"),
    [domain, select] = useState("ALL");
  return (
    <div className="scrim" onClick={close}>
      <section
        role="dialog"
        aria-label="TRIARCH Copilot"
        className="drawer"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="panelHead">
          <h2>
            <Sparkles /> TRIARCH Copilot
          </h2>
          <button aria-label="Close Copilot" onClick={close}>
            <X />
          </button>
        </div>
        <p>
          {demo ? "Simulation" : "Device mode"} · Ask for a current room,
          response or carbon summary.
        </p>
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            set(await act("copilot/ask", { question: q, domain }));
          }}
        >
          <select
            aria-label="Domain"
            value={domain}
            onChange={(e) => select(e.target.value)}
          >
            {["ALL", "AIR", "EMERGENCY", "CARBON"].map((k) => (
              <option key={k}>{k}</option>
            ))}
          </select>
          <textarea
            aria-label="Question"
            required
            maxLength="500"
            value={q}
            onChange={(e) => ask(e.target.value)}
          />
          <button className="primary" disabled={busy}>
            <Send />
            {busy ? "Checking…" : "Ask Copilot"}
          </button>
        </form>
        {answer && (
          <>
            <p className="answer">{answer.answer}</p>
            <Pill>{answer.evaluation_source}</Pill>
          </>
        )}
      </section>
    </div>
  );
}
