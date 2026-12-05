
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import {
  Activity,
  BellRing,
  Check,
  ChevronRight,
  Clock3,
  ClipboardList,
  Download,
  Droplets,
  Flame,
  FlaskConical,
  Gauge,
  History,
  Hospital,
  Languages,
  LayoutDashboard,
  Monitor,
  Radio,
  Settings2,
  ShieldCheck,
  Siren,
  Thermometer,
  Wind,
  X,
  Zap,
  Volume2,
  WifiOff,
} from "lucide-react";
import {
  bool,
  continuitySummary,
  duration,
  energyView,
  fmt,
  getAnnouncement,
  HAZARD_LABELS,
  latestNodeTimestamp,
  NODE_A,
  NODE_B,
  NODE_STATUSES,
  parseContinuityResponse,
  PENALTY_LABELS,
  REASONS,
  seconds,
  stamp,
} from "./consoleState.js";
import ward from "./room.svg";
import PatientVoicePanel from "./lang/PatientVoicePanel";
import StaffReplyPanel from "./lang/StaffReplyPanel";
import TranslatedReportView from "./lang/TranslatedReportView";
import "./triarch.css";
import "./station.css";

const Engineering = lazy(() => import("./Engineering"));
const params = new URLSearchParams(location.search);
const demo = params.get("mode") === "demo",
  kiosk = location.pathname === "/kiosk";
const mode = demo ? "demo" : "live";
const tabs = [
  ["ward", "Ward overview", LayoutDashboard],
  ["response", "Response", BellRing],
  ["energy", "Energy", Zap],
];
const scenarios = [
  ["NORMAL", "Normal conditions"],
  ["STALE_AIR", "Poor air"],
  ["SMOKE", "Smoke alert"],
  ["FIRE", "Flame alert"],
  ["RECOVERY", "Recovery"],
];
const url = (p) => "/api/" + p + "?demo=" + Number(demo);

function createTimeoutSignal(timeoutMs, externalSignal) {
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort(new DOMException("Request timed out", "TimeoutError"));
  }, timeoutMs);
  const onAbort = () => {
    controller.abort(externalSignal?.reason);
  };
  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort(externalSignal.reason);
    } else {
      externalSignal.addEventListener("abort", onAbort, { once: true });
    }
  }
  return {
    signal: controller.signal,
    cleanup: () => {
      clearTimeout(timer);
      if (externalSignal) {
        externalSignal.removeEventListener("abort", onAbort);
      }
    },
  };
}

async function api(path, body, { signal, timeoutMs = 8000 } = {}) {
  const { signal: combinedSignal, cleanup } = createTimeoutSignal(
    timeoutMs,
    signal,
  );
  try {
    const res = await fetch(url(path), {
      method: body === undefined ? "GET" : "POST",
      cache: "no-store",
      headers: { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: combinedSignal,
    });
    const data = await res.json().catch(() => null);
    if (!res.ok || !data) {
      throw Error(
        typeof data?.detail === "string"
          ? data.detail
          : "Gateway request failed (" + res.status + ")",
      );
    }
    return data;
  } finally {
    cleanup();
  }
}

function Modal({ title, close, children }) {
  const ref = useRef(null);
  const titleId = useId();
  const closeRef = useRef(close);
  closeRef.current = close;

  useEffect(() => {
    const el = ref.current;
    if (el && !el.open) {
      el.showModal();
    }
    return () => {
      if (el?.open) el.close();
    };
  }, []);

  return (
    <dialog
      ref={ref}
      aria-modal="true"
      aria-labelledby={titleId}
      onCancel={(e) => {
        e.preventDefault();
        closeRef.current();
      }}
      onClick={(e) => {
        if (e.target === ref.current) close();
      }}
    >
      <div className="inside">
        <div className="lineup">
          <h2 id={titleId}>{title}</h2>
          <button
            type="button"
            aria-label="Close"
            className="square"
            onClick={close}
          >
            <X aria-hidden="true" />
          </button>
        </div>
        {children}
      </div>
    </dialog>
  );
}

function Tag({ tone = "", children }) {
  return <span className={"tag " + tone}>{children}</span>;
}

function Box({ title, icon: I, action, children, extra = "", historical = false }) {
  return (
    <section
      className={"box " + (historical ? "historical " : "") + extra}
    >
      <div className="lineup">
        <h2>
          {I && <I aria-hidden="true" />}
          {title}
        </h2>
        {action}
      </div>
      {children}
    </section>
  );
}

function Value({ label, value, icon: I }) {
  return (
    <div className="reading">
      <span>
        {I && <I aria-hidden="true" />}
        {label}
      </span>
      <strong>{value}</strong>
    </div>
  );
}

function Empty({ icon: I, title, children }) {
  return (
    <div className="empty">
      <I aria-hidden="true" />
      <strong>{title}</strong>
      <p>{children}</p>
    </div>
  );
}

function Timer({ d, inc, lost }) {
  const [now, set] = useState(() => Date.now());
  useEffect(() => {
    if (lost || d.acknowledged_at != null) return undefined;
    const t = setInterval(() => set(Date.now()), 1000);
    return () => clearInterval(t);
  }, [lost, d.acknowledged_at]);
  const elapsed =
    (d.acknowledged_at ?? now / 1000 + d.offset) - seconds(inc.opened_at);
  return <strong className="timer">{duration(Math.max(0, elapsed))}</strong>;
}

function Sensors({ d, lost }) {
  const a = d.nodes[NODE_A].values,
    b = d.nodes[NODE_B].values;
  const groups = [
    [
      "Air and comfort",
      NODE_A,
      [
        ["MQ135 · raw response", fmt(a.mq135, " counts")],
        ["DHT11 · temperature", fmt(a.temp_c, " °C")],
        ["DHT11 · humidity", fmt(a.rh_pct, "%")],
        ["Flame input", bool(a.flame, "Triggered", "Inactive")],
        ["Daylight · LDR", fmt(a.ldr_pct, "%")],
        ["Shade position feedback", fmt(a.servo_actual, "°")],
      ],
    ],
    [
      "Activity and maintenance",
      NODE_B,
      [
        ["Sound · relative RMS", fmt(b.sound_rms, " counts")],
        ["PIR motion", bool(b.motion, "Detected", "No motion signal")],
        [
          "Infrared obstacle",
          bool(b.obstacle, "Detected", "No obstacle signal"),
        ],
        ["Ultrasonic distance", fmt(b.distance_cm, " cm")],
        ["Water probe", bool(b.water_detected, "Wet", "Dry")],
        ["Water · raw", fmt(b.water_raw, " counts")],
        ["Planter moisture", fmt(b.soil_pct, "%")],
        ["Soil · raw", fmt(b.soil_raw, " counts")],
      ],
    ],
    [
      "Support systems",
      NODE_B,
      [
        ["MQ7 · experimental raw input", fmt(b.mq7_raw, " counts")],
        ["Physical SOS input", bool(b.sos, "Pressed", "Released")],
        ["GPS fix", Array.isArray(b.gps) ? b.gps.join(", ") : "—"],
        ["Fan feedback", bool(b.fan_actual, "Running", "Off")],
        ["Validated DC power", fmt(d.energy.power_w, " W", 4)],
      ],
    ],
  ];
  return (
    <>
      {lost && (
        <p role="note">
          Gateway disconnected: values below are from the last cached snapshot.
        </p>
      )}
      <p>
        {demo
          ? "These are isolated drill inputs."
          : "Only current device samples appear here."}{" "}
        A dash means unavailable. Raw readings cannot establish exposure,
        occupancy or patient condition.
      </p>
      {groups.map(([title, node, items]) => (
        <section className="group" key={title}>
          <h3>{title}</h3>
          <small>
            Node {node === NODE_A ? "A" : "B"} ·{" "}
            {NODE_STATUSES[d.nodes[node].status] ?? "Unknown"} ·{" "}
            {stamp(d.nodes[node].ts)}
          </small>
          {items.map(([label, value]) => (
            <Value key={label} label={label} value={value} />
          ))}
        </section>
      ))}
      <p>
        RFID acknowledgements appear in the incident timeline. The MQ7 needs
        separate heater validation. No alcohol sensor is fitted.
      </p>
      {d.penalties && (
        <section className="group">
          <h3>Room index deductions</h3>
          <p>
            The relative index starts at 100. Prototype thresholds apply to
            available inputs. A flame warning caps the index at 10.
          </p>
          {Object.entries(d.penalties)
            .filter(([k, v]) => k !== "voc" || v > 0)
            .map(([k, v]) => (
              <Value
                key={k}
                label={PENALTY_LABELS[k] ?? k}
                value={fmt(v, " points")}
              />
            ))}
        </section>
      )}
    </>
  );
}

function IncidentList({ items, open }) {
  if (!items.length)
    return (
      <Empty icon={ClipboardList} title="No incidents recorded">
        Local alerts and staff actions will appear here.
      </Empty>
    );
  return items.map((x) => (
    <button
      type="button"
      key={x.id}
      className="record"
      onClick={() => open(x.id)}
    >
      <span>
        <b>{REASONS[x.category] ?? "Room alert"}</b>
        <small>{stamp(x.opened_at)}</small>
      </span>
      <Tag
        tone={
          x.status === "open"
            ? "alarm"
            : x.status === "acknowledged"
              ? "warn"
              : "ok"
        }
      >
        {x.status}
      </Tag>
      <ChevronRight aria-hidden="true" />
    </button>
  ));
}

function ScoreGauge({ score, hazard }) {
  const color = hazard?.startsWith("CRITICAL")
    ? "#dc2626"
    : score == null
      ? "#a1a1aa"
      : score < 35
        ? "#dc2626"
        : score < 70
          ? "#d97706"
          : "#059669";
  return (
    <div className="gauge" aria-hidden="true">
      <svg viewBox="0 0 120 120">
        <circle cx="60" cy="60" r="51" stroke="#e4e4e7" />
        <circle
          cx="60"
          cy="60"
          r="51"
          stroke={color}
          strokeLinecap="round"
          strokeDasharray={(score ?? 0) * 3.204 + " 321"}
          transform="rotate(-90 60 60)"
        />
      </svg>
      <strong>{score == null ? "—" : fmt(score, "", 0)}</strong>
      <small>room index</small>
    </div>
  );
}

function Ward({ d, show, go, active, open, lost }) {
  const a = d.nodes[NODE_A].values,
    b = d.nodes[NODE_B].values,
    nodeAStatus = d.nodes[NODE_A].status,
    nodeBStatus = d.nodes[NODE_B].status,
    count = Object.values(d.nodes).filter(
      (n) => n.status === "reporting",
    ).length;
  const latestTs = latestNodeTimestamp(d.nodes);
  const ev = energyView(d.energy);
  const warning = d.hazard.startsWith("CRITICAL"),
    good = d.hazard === "OPTIMAL" && !active && !lost;
  const title = lost
    ? "Gateway disconnected"
    : active
      ? active.status === "open"
        ? "Response needed"
        : "Staff acknowledged"
      : (HAZARD_LABELS[d.hazard] ?? "Check room status");
  const detail = lost
    ? "Cached snapshot only. Reconnecting to the local gateway."
    : active
      ? (REASONS[active.category] ?? "Room alert") +
      (active.status === "open"
        ? " · Next: acknowledge on Response."
        : " · Acknowledged · Next: resolve after room check.")
      : !count
        ? d.hazard === "STALE"
          ? "Readings expired. Waiting for fresh signed sensor packets."
          : d.hazard === "CALIBRATING"
            ? "Sensors are warming up before room index evaluation."
            : "Waiting for a signed sensor packet. Readings will appear as each node connects."
        : d.score == null
          ? d.hazard === "CALIBRATING"
            ? "Sensors warming up. Room index unlocks once both nodes are ready."
            : "The room index needs fresh, complete readings from both nodes."
          : "Relative room index " +
          fmt(d.score, " / 100", 0) +
          ". " +
          (demo
            ? "Based on simulated readings."
            : "Based on recent environmental readings.");
  const nodesNotice =
    lost
      ? "Historical snapshot · " + stamp(latestTs)
      : nodeAStatus !== "reporting" || nodeBStatus !== "reporting"
        ? `Node A: ${NODE_STATUSES[nodeAStatus] ?? "Unknown"} · Node B: ${NODE_STATUSES[nodeBStatus] ?? "Unknown"
        }`
        : `${demo ? "Simulation" : "Device data"} · ${stamp(latestTs)}`;

  return (
    <>
      <section
        aria-label="Room summary metrics"
        className={"kpiStrip " + (lost ? "historical" : "")}
      >
        <div className="kpiCell">
          <div className="kpiHead">
            <Gauge aria-hidden="true" />
            <span>Room index</span>
          </div>
          <strong>{d.score == null ? "—" : fmt(d.score, " / 100", 0)}</strong>
          <small>
            {active
              ? `${REASONS[active.category] ?? "Alert"} · ${active.status}`
              : (HAZARD_LABELS[d.hazard] ?? "Check status")}{" "}
            · {count}/2 nodes
          </small>
        </div>
        <div className="kpiCell">
          <div className="kpiHead">
            <Siren aria-hidden="true" />
            <span>Open SOS</span>
          </div>
          <strong>{active ? "1" : "0"}</strong>
          <small className={active ? "deltaNeg" : "deltaPos"}>
            {active
              ? active.status === "open"
                ? "Response needed"
                : "Staff acknowledged"
              : "No active incidents"}
          </small>
        </div>
        <div className="kpiCell">
          <div className="kpiHead">
            <Wind aria-hidden="true" />
            <span>Air · MQ135</span>
          </div>
          <strong>{fmt(a.mq135, " counts")}</strong>
          <small>
            {fmt(a.temp_c, " °C")} · {fmt(a.rh_pct, "% RH")} ·{" "}
            {bool(a.flame, "Flame!", "No flame")}
          </small>
        </div>
        <div className="kpiCell">
          <div className="kpiHead">
            <Zap aria-hidden="true" />
            <span>Fan power</span>
          </div>
          <strong>{fmt(d.energy.power_w, " W", 4)}</strong>
          <small>
            {fmt(d.energy.wh, " Wh", 5)} ·{" "}
            {demo ? "Simulated DC" : "Measured DC"}
          </small>
        </div>
      </section>
      <div className="layout bento">
        <section className={"hero " + (lost ? "historical" : "")}>
          <div className="intro">
            <span className="overline">
              <Hospital aria-hidden="true" /> {d.room}
            </span>
            <h2>{title}</h2>
            <p>{detail}</p>
            <div className="buttons">
              <button
                type="button"
                className={active ? "primary" : ""}
                onClick={() => (active ? go("response") : show("system"))}
              >
                {active ? "Open response" : "View connections"}
                <ChevronRight aria-hidden="true" />
              </button>
              <button type="button" onClick={() => show("sensors")}>
                All sensors
              </button>
            </div>
          </div>
          <div className="heroArt">
            <img src={ward} alt="Illustration of a hospital room" />
          </div>
          <div className="herofoot">
            <Tag
              tone={
                lost ? "warn" : active || warning ? "alarm" : good ? "ok" : ""
              }
            >
              {lost
                ? "Historical snapshot"
                : active
                  ? "Active SOS"
                  : demo
                    ? "Drill readings"
                    : count
                      ? "Device readings"
                      : "Awaiting data"}
            </Tag>
            <span className="footMeta">
              {count} of 2 nodes reporting ·{" "}
              {latestTs != null
                ? (lost ? "Snapshot " : "Updated ") + stamp(latestTs)
                : "No samples yet"}
            </span>
          </div>
        </section>
        <Box
          title="Room conditions"
          icon={Activity}
          historical={lost}
          action={
            <button
              type="button"
              className="textBtn"
              onClick={() => show("sensors")}
            >
              All sensors
              <ChevronRight aria-hidden="true" />
            </button>
          }
        >
          <p className="cardMeta">{nodesNotice}</p>
          <div className="ringCenter">
            <ScoreGauge score={d.score} hazard={d.hazard} />
          </div>
          <Value
            icon={Thermometer}
            label="Temperature"
            value={fmt(a.temp_c, " °C")}
          />
          <Value icon={Droplets} label="Humidity" value={fmt(a.rh_pct, "%")} />
          <Value
            icon={Wind}
            label="Air sensor · MQ135"
            value={fmt(a.mq135, " counts")}
          />
          <Value
            icon={Flame}
            label="Flame input"
            value={bool(a.flame, "Triggered", "Inactive")}
          />
          <Value
            icon={Volume2}
            label="Sound level"
            value={fmt(b.sound_rms, " RMS")}
          />
        </Box>
      </div>
      {(b.water_detected || b.obstacle) && (
        <div className="callout">
          Maintenance check ·{" "}
          {[
            b.water_detected && "Water detected",
            b.obstacle && "Obstacle signal",
          ]
            .filter(Boolean)
            .join(" · ")}
        </div>
      )}
      <div className="layout">
        <Box
          title="Recent incidents"
          icon={History}
          historical={lost}
          action={
            <button
              type="button"
              className="textBtn"
              onClick={() => go("response")}
            >
              View history
              <ChevronRight aria-hidden="true" />
            </button>
          }
        >
          <IncidentList items={d.incidents.slice(0, 3)} open={open} />
        </Box>
        <Box
          title="Fan energy"
          icon={Zap}
          historical={lost}
          action={
            <button
              type="button"
              className="textBtn"
              onClick={() => go("energy")}
            >
              Details
              <ChevronRight aria-hidden="true" />
            </button>
          }
        >
          <div className="numbers">
            <div>
              <small>Current power</small>
              <strong>{fmt(d.energy.power_w, " W", 4)}</strong>
            </div>
            <div>
              <small>Recorded energy</small>
              <strong>{fmt(d.energy.wh, " Wh", 5)}</strong>
            </div>
          </div>
          <p>
            {d.energy.power_w == null
              ? ev.meterStale
                ? "Meter reading stale · last sample " + stamp(d.energy.meter_ts)
                : "Waiting for a validated voltage and current pair."
              : (demo
                ? "Simulated DC fan circuit."
                : "Measured DC fan circuit only.") +
              " Updated " +
              stamp(d.energy.meter_ts) +
              "."}
          </p>
        </Box>
      </div>
    </>
  );
}

function Report({ id, revision, lost }) {
  const [r, set] = useState(null),
    [error, fail] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    let current = true;
    api("response/incidents/" + id + "/report", undefined, {
      signal: controller.signal,
    })
      .then((x) => {
        if (current) {
          set(x);
          fail("");
        }
      })
      .catch((e) => {
        if (current && e.name !== "AbortError") fail(e.message);
      });
    return () => {
      current = false;
      controller.abort();
    };
  }, [id, revision, lost]);

  if (error) return <p role="alert">{error}</p>;
  if (!r || r.incident.id !== id) return <p>Loading incident…</p>;
  const start = seconds(r.incident.opened_at),
    ack = r.timeline.find((e) => e.kind === "acknowledged");
  return (
    <>
      <p>
        {REASONS[r.incident.category] ?? "Room alert"} · {r.incident.status} ·{" "}
        {demo ? "Simulation" : "Device record"}
      </p>
      <small className="monoId">{id}</small>
      <ol className="timeline">
        {r.timeline.map((e) => (
          <li key={e.kind}>
            <b>{e.label}</b>
            <small>{stamp(e.timestamp)}</small>
          </li>
        ))}
      </ol>
      <Value
        label="Time to acknowledge"
        value={ack ? duration(seconds(ack.timestamp) - start) : "—"}
      />
      <Value
        label="Time to resolve"
        value={
          r.incident.closed_at
            ? duration(seconds(r.incident.closed_at) - start)
            : "—"
        }
      />
      <Value
        label="Capsule signature"
        value={
          r.integrity.capsule_signature_valid ? "Verified" : "Check failed"
        }
      />
      <Value label="Local ledger" value={r.integrity.ledger_status} />
      <TranslatedReportView incidentId={id} revision={revision} />
      <a
        className="button primary tri-lang-noprint"
        download={"triarch-incident-" + id + ".json"}
        href={url("response/incidents/" + id + "/report")}
      >
        <Download aria-hidden="true" />
        Download JSON report
      </a>
    </>
  );
}

function ResponsePage({ d, active, open, show, act, disabled, lost }) {
  const [filter, set] = useState("all");
  const [patientLang, setPatientLang] = useState("kn-IN");
  const [msgRev, setMsgRev] = useState(0);
  return (
    <div className="layout">
      <Box title="Current response" icon={BellRing} historical={lost}>
        {!active ? (
          <Empty icon={ShieldCheck} title="No open SOS on this gateway">
            Use Raise SOS to start a local incident. No external service is
            contacted.
          </Empty>
        ) : (
          <>
            <p className="statusRow">
              <Tag tone={active.status === "open" ? "alarm" : "warn"}>
                {active.status}
              </Tag>
              <small>{demo ? "Simulation" : "Device record"}</small>
            </p>
            <h2>
              {d.room} · {REASONS[active.category] ?? "Room alert"}
            </h2>
            <p>Opened {stamp(active.opened_at)}</p>
            {d.flags.length > 1 && (
              <p>
                Also reported ·{" "}
                {d.flags
                  .slice(1)
                  .map((x) => x.replaceAll("_", " ").toLowerCase())
                  .join(", ")}
              </p>
            )}
            <div className="reading">
              <span>
                {d.acknowledged_at
                  ? "Acknowledged after"
                  : "Waiting for acknowledgement"}
              </span>
              <Timer d={d} inc={active} lost={lost} />
            </div>
            <div className="buttons">
              {d.acknowledged_at ? (
                <button
                  type="button"
                  disabled={disabled}
                  className="primary"
                  onClick={() => show("resolve")}
                >
                  Resolve after room check
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    disabled={disabled}
                    className="primary"
                    onClick={() =>
                      act(
                        "response/incidents/" + active.id + "/acknowledge",
                        {},
                        undefined,
                        "Incident acknowledged.",
                      )
                    }
                  >
                    <Check aria-hidden="true" />
                    Acknowledge
                  </button>
                  {demo && (
                    <button
                      type="button"
                      disabled={disabled}
                      onClick={() =>
                        act(
                          "breathenet/rfid-scan",
                          { uid: "B002" },
                          undefined,
                          "Staff badge acknowledged incident.",
                        )
                      }
                    >
                      Simulate staff badge
                    </button>
                  )}
                </>
              )}
            </div>
            <Report
              key={active.id}
              id={active.id}
              revision={active.status + d.flags.join()}
              lost={lost}
            />
          </>
        )}
      </Box>
      <Box
        title="Incident history"
        icon={History}
        historical={lost}
        action={
          <select
            aria-label="Filter incidents"
            value={filter}
            onChange={(e) => set(e.target.value)}
          >
            {["all", "open", "acknowledged", "resolved"].map((x) => (
              <option key={x} value={x}>
                {x === "all" ? "All statuses" : x}
              </option>
            ))}
          </select>
        }
      >
        <IncidentList
          items={d.incidents.filter(
            (x) => filter === "all" || x.status === filter,
          )}
          open={open}
        />
      </Box>
      <Box title="Patient multilingual message" icon={Languages} historical={lost}>
        <PatientVoicePanel
          activeIncidentId={active?.id || null}
          lang={patientLang}
          onLangChange={setPatientLang}
          onMessageSaved={() => setMsgRev((n) => n + 1)}
        />
      </Box>
      <Box title="Staff reply & translation" icon={Languages} historical={lost}>
        <StaffReplyPanel
          activeIncidentId={active?.id || null}
          lang={patientLang}
          onLangChange={setPatientLang}
          refreshSignal={msgRev}
        />
      </Box>
    </div>
  );
}

function Energy({ d, act, disabled, lost }) {
  const e = d.energy,
    ev = energyView(e),
    run = ev.activeRun;
  return (
    <>
      <div className="layout">
        <Box title="Monitored fan circuit" icon={Zap} historical={lost}>
          <p className="cardMeta">
            {demo ? "Simulated DC circuit" : "Measured DC circuit"} ·{" "}
            {lost ? "Historical snapshot" : "Gateway telemetry"}
          </p>
          <div className="numbers">
            <div>
              <small>Power now</small>
              <strong>{fmt(e.power_w, " W", 4)}</strong>
            </div>
            <div>
              <small>Integrated energy</small>
              <strong>{fmt(e.wh, " Wh", 5)}</strong>
            </div>
          </div>
          {demo && (
            <details className="simGuide">
              <summary>Try a simulated fan comparison</summary>
              <p>
                Use normal conditions. Select Fan on and record a baseline. Stop
                after coverage appears. Select Fan off and repeat for the
                comparison. Restore automatic mode when finished.
              </p>
              <div className="buttons">
                {[1, 0].map((fan) => (
                  <button
                    type="button"
                    key={fan}
                    disabled={disabled}
                    onClick={() =>
                      act(
                        "breathenet/control",
                        { auto_mode: false, fan_relay: fan },
                        undefined,
                        "Simulated fan " + (fan ? "on." : "off."),
                      )
                    }
                  >
                    Fan {fan ? "on" : "off"}
                  </button>
                ))}
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() =>
                    act(
                      "breathenet/control",
                      { auto_mode: true },
                      undefined,
                      "Automatic fan control restored.",
                    )
                  }
                >
                  Restore automatic
                </button>
              </div>
              <p>
                Simulation uses the owner-reported 12 V and 0.8 A nominal fan
                rating when on, and zero current when off. Wait for the next
                sample after each change.
              </p>
            </details>
          )}
          <Value label="Valid sample coverage" value={duration(e.seconds)} />
          <Value
            label="Last valid meter sample"
            value={
              ev.meterStale
                ? "Stale (" + stamp(e.meter_ts) + ")"
                : stamp(e.meter_ts)
            }
          />
          <p>
            Power requires a validated DC voltage and current pair. Energy
            covers recorded intervals up to 15 seconds apart. Gaps are excluded.
          </p>
        </Box>
        <Box
          title="Compare operating periods"
          icon={Gauge}
          historical={lost}
          action={
            ev.compStatus && (
              <Tag tone={ev.compStatusTone}>
                {ev.compStatus.replaceAll("_", " ")}
              </Tag>
            )
          }
        >
          <p>
            Record a baseline, stop it, then record a comparison under similar
            conditions. Only use a nonclinical model load.
          </p>
          <div className="buttons">
            {run ? (
              <button
                type="button"
                disabled={disabled}
                onClick={() =>
                  act(
                    "runs/stop",
                    {},
                    undefined,
                    (run.mode === "baseline" ? "Baseline" : "Comparison") +
                    " period stopped.",
                  )
                }
              >
                Stop {run.mode === "baseline" ? "baseline" : "comparison"}
              </button>
            ) : (
              <>
                {["baseline", "optimized"].map((m) => (
                  <button
                    type="button"
                    key={m}
                    disabled={disabled || e.power_w == null}
                    onClick={() =>
                      act(
                        "runs/start",
                        { mode: m },
                        undefined,
                        (m === "baseline" ? "Baseline" : "Comparison") +
                        " period started.",
                      )
                    }
                  >
                    Start {m === "baseline" ? "baseline" : "comparison"}
                  </button>
                ))}
              </>
            )}
          </div>
          {run && (
            <p role="status">
              {run.seconds > 0
                ? "This period has " +
                  duration(run.seconds) +
                  " of usable readings."
                : "Waiting for two valid samples in this period. Stopping now leaves the comparison unavailable."}
            </p>
          )}
          <Value label={ev.comparisonLabel} value={ev.comparisonValue} />
          {ev.pairLabel && (
            <Value label="Contributing trials" value={ev.pairLabel} />
          )}
          <small>{ev.comparisonNote}</small>
        </Box>
      </div>
      <Box title="Measurement history" icon={History} historical={lost}>
        {!ev.runs.length ? (
          <Empty icon={Clock3} title="No periods recorded">
            A fan rating alone cannot establish savings.
          </Empty>
        ) : (
          ev.runs.map((r) => (
            <div className="reading runRow" key={r.key}>
              <div className="runTitle">
                <span>{r.title}</span>
                {r.roleTag && <Tag tone="ok">{r.roleTag}</Tag>}
              </div>
              <strong>{r.metricsText}</strong>
            </div>
          ))
        )}
      </Box>
    </>
  );
}

function Console() {
  const route = () =>
    tabs.find(([id]) => location.hash === "#" + id)?.[0] || "ward";
  const [tab, setTab] = useState(route),
    [d, set] = useState(null),
    [lost, disconnect] = useState(false),
    [modal, show] = useState(""),
    [busy, lock] = useState(false),
    [error, fail] = useState(""),
    [liveSOS, setLiveSOS] = useState(false),
    [continuity, setContinuity] = useState(() =>
      demo ? null : { state: "loading", valid: false },
    ),
    [announcement, setAnnouncement] = useState("");

  const stationSeq = useRef(0),
    continuitySeq = useRef(0),
    liveSosSeq = useRef(0),
    stationAbort = useRef(null),
    continuityAbort = useRef(null),
    liveSosAbort = useRef(null),
    hasDataRef = useRef(false),
    guard = useRef(false),
    prevAnnouncedRef = useRef(null),
    openerRef = useRef(null),
    wasModalOpenRef = useRef(false);

  const openModal = useCallback((nextModal) => {
    if (nextModal && !wasModalOpenRef.current) {
      openerRef.current =
        document.activeElement instanceof HTMLElement
          ? document.activeElement
          : null;
    }
    show(nextModal);
  }, []);

  const refresh = useCallback(async () => {
    const n = ++stationSeq.current;
    stationAbort.current?.abort();
    const controller = new AbortController();
    stationAbort.current = controller;
    try {
      const data = await api("station", undefined, {
        signal: controller.signal,
      });
      if (stationSeq.current === n) {
        hasDataRef.current = true;
        set({ ...data, offset: data.server_time - Date.now() / 1000 });
        disconnect(false);
        fail((prev) =>
          prev.startsWith("Drill updates paused") ||
            prev.startsWith("Gateway request failed")
            ? ""
            : prev,
        );
      }
    } catch (e) {
      if (e.name === "AbortError" && stationSeq.current !== n) return;
      if (stationSeq.current === n) disconnect(true);
    }
  }, []);

  const refreshContinuity = useCallback(async () => {
    if (demo) return;
    const n = ++continuitySeq.current;
    continuityAbort.current?.abort();
    const controller = new AbortController();
    continuityAbort.current = controller;
    const { signal, cleanup } = createTimeoutSignal(4000, controller.signal);
    try {
      const res = await fetch("/api/continuity", {
        cache: "no-store",
        signal,
      });
      const data = await res.json().catch(() => null);
      if (continuitySeq.current === n) {
        setContinuity(
          parseContinuityResponse({
            ok: res.ok,
            status: res.status,
            data,
          }),
        );
      }
    } catch (e) {
      if (continuitySeq.current !== n) return;
      if (e.name === "AbortError" && controller.signal.aborted) return;
      setContinuity(
        parseContinuityResponse({
          ok: false,
          status: null,
          data: null,
          errorKind: e.name === "TimeoutError" ? "timeout" : "network",
        }),
      );
    } finally {
      cleanup();
    }
  }, []);

  const refreshLiveSOS = useCallback(async () => {
    if (!demo) return;
    const n = ++liveSosSeq.current;
    liveSosAbort.current?.abort();
    const controller = new AbortController();
    liveSosAbort.current = controller;
    const { signal, cleanup } = createTimeoutSignal(4000, controller.signal);
    try {
      const res = await fetch("/api/station?demo=0", {
        cache: "no-store",
        signal,
      });
      if (!res.ok) return;
      const x = await res.json().catch(() => null);
      if (
        liveSosSeq.current === n &&
        x &&
        typeof x === "object" &&
        "active_id" in x
      ) {
        setLiveSOS(Boolean(x.active_id));
      }
    } catch {
      /* Keep any previous device warning visible. */
    } finally {
      cleanup();
    }
  }, []);

  useEffect(() => {
    let alive = true;
    let ws = null;
    let reconnectTimer = null;
    let wsWasConnected = false;
    let reconnectDelay = 1500;

    const poll = async () => {
      if (demo) {
        const tickPromise = api("demo/tick", {}, { timeoutMs: 4000 })
          .then(() => {
            if (alive) {
              fail((prev) =>
                prev.startsWith("Drill updates paused") ? "" : prev,
              );
            }
          })
          .catch(() => {
            if (alive) fail("Drill updates paused. Check the gateway.");
          });
        if (!hasDataRef.current) {
          await tickPromise;
        }
        if (alive) {
          refresh();
          refreshLiveSOS();
        }
      } else if (alive) {
        refresh();
        refreshContinuity();
      }
    };

    const connectWs = () => {
      if (!alive) return;
      ws = new WebSocket(
        (location.protocol === "https:" ? "wss://" : "ws://") +
        location.host +
        "/ws",
      );
      ws.onopen = () => {
        reconnectDelay = 1500;
        if (wsWasConnected && alive) {
          poll();
        }
        wsWasConnected = true;
      };
      ws.onmessage = (e) => {
        if (!alive) return;
        if (
          typeof e.data === "string" &&
          (e.data.includes("TELEMETRY_TICK") ||
            e.data.includes("SOS_TRIGGERED") ||
            e.data.includes("BREATHENET_ALERT"))
        ) {
          refresh();
          if (demo) refreshLiveSOS();
          else refreshContinuity();
        }
      };
      ws.onclose = () => {
        if (!alive) return;
        reconnectTimer = setTimeout(() => {
          reconnectDelay = Math.min(reconnectDelay * 1.5, 8000);
          connectWs();
        }, reconnectDelay);
      };
      ws.onerror = () => {
        ws?.close();
      };
    };

    poll();
    const interval = setInterval(poll, 5000);
    connectWs();

    const nav = () => {
      setTab(route());
      show("");
      fail("");
      window.scrollTo(0, 0);
    };
    const onOnline = () => {
      if (alive) poll();
    };
    window.addEventListener("hashchange", nav);
    window.addEventListener("online", onOnline);

    return () => {
      alive = false;
      stationSeq.current++;
      continuitySeq.current++;
      liveSosSeq.current++;
      stationAbort.current?.abort();
      continuityAbort.current?.abort();
      liveSosAbort.current?.abort();
      clearInterval(interval);
      clearTimeout(reconnectTimer);
      ws?.close();
      window.removeEventListener("hashchange", nav);
      window.removeEventListener("online", onOnline);
    };
  }, [refresh, refreshContinuity, refreshLiveSOS]);

  useEffect(() => {
    if (!d) return;
    const activeInc = d.incidents.find((x) => x.id === d.active_id) ?? null;
    const curr = {
      lost,
      hazard: d.hazard,
      room: d.room,
      activeId: activeInc?.id ?? null,
      activeStatus: activeInc?.status ?? null,
      activeCategory: activeInc?.category ?? null,
      liveSOS,
      continuityState: continuity?.state ?? null,
    };
    const msg = getAnnouncement(prevAnnouncedRef.current, curr, { demo });
    prevAnnouncedRef.current = curr;
    if (msg) setAnnouncement(msg);
  }, [d, lost, liveSOS, continuity]);

  const go = (t) => {
    location.hash = t;
    show("");
  };

  async function act(path, body, next, announceText) {
    if (guard.current || lost) return;
    guard.current = true;
    lock(true);
    fail("");
    try {
      await api(path, body);
      await refresh();
      show("");
      if (announceText) setAnnouncement(announceText);
      if (next) go(next);
    } catch (e) {
      fail(e.message);
      await refresh();
    } finally {
      guard.current = false;
      lock(false);
    }
  }

  const modalKind = modal.split("/")[0];
  const isModalOpen = Boolean(
    d &&
    (modalKind === "sensors" ||
      modalKind === "system" ||
      modalKind === "sos" ||
      modalKind === "resolve" ||
      modalKind === "drill" ||
      modalKind === "report"),
  );

  useEffect(() => {
    if (wasModalOpenRef.current && !isModalOpen) {
      const opener = openerRef.current;
      openerRef.current = null;
      requestAnimationFrame(() => {
        if (opener && opener.isConnected) {
          opener.focus();
        } else {
          document.getElementById("main-content")?.focus();
        }
      });
    }
    wasModalOpenRef.current = isModalOpen;
  }, [isModalOpen]);

  if (!d)
    return (
      <main id="main-content" tabIndex={-1} className="station boot">
        <Activity aria-hidden="true" />
        <span>
          {lost
            ? "Gateway unavailable. Reconnecting…"
            : "Connecting to local gateway…"}
        </span>
        {lost && (
          <button type="button" onClick={refresh}>
            Retry now
          </button>
        )}
      </main>
    );

  const active = d.incidents.find((x) => x.id === d.active_id),
    disabled = busy || lost;
  const open = (id) => openModal("report/" + id),
    close = () => {
      show("");
      fail("");
    };
  const props = { d, active, go, show: openModal, open, act, disabled, lost };
  // "/" is the TRIARCH Command console; stay inside the hospital console with classic=1.
  const switchURL =
    location.pathname + (kiosk ? "?" : "?classic=1&") + "mode=" + (demo ? "live" : "demo") + "#" + tab;
  const contSummary = continuitySummary(continuity, { demo, lost });

  const notice = error && (
    <div role="alert" className="callout">
      <span>{error}</span>
      <button
        type="button"
        className="square"
        onClick={() => fail("")}
        aria-label="Dismiss error"
      >
        <X aria-hidden="true" />
      </button>
    </div>
  );

  const actions = (
    <div className="buttons">
      {demo && (
        <button type="button" onClick={() => openModal("drill")}>
          <FlaskConical aria-hidden="true" />
          Run drill
        </button>
      )}
      <button
        type="button"
        className="sos"
        disabled={disabled && !active}
        onClick={() => (active ? go("response") : openModal("sos"))}
      >
        <Siren aria-hidden="true" />
        {active ? "View SOS" : "Raise SOS"}
      </button>
    </div>
  );

  const dialogs = {
    sensors: ["Sensor inventory", <Sensors d={d} lost={lost} />],
    system: [
      "Connections and tools",
      <>
        <Value
          label="Local gateway"
          value={lost ? "Disconnected (historical snapshot)" : "Reachable"}
        />
        {[NODE_A, NODE_B].map((n, i) => (
          <Value
            key={n}
            label={
              "ESP32 " +
              (i ? "B" : "A") +
              " · " +
              (NODE_STATUSES[d.nodes[n].status] ?? "Unknown")
            }
            value={stamp(d.nodes[n].ts)}
          />
        ))}
        <section className="group">
          <div className="lineup">
            <h3>NXP heartbeat</h3>
            <Tag tone={contSummary.tone}>{contSummary.label}</Tag>
          </div>
          <Value label="Sequence" value={contSummary.sequenceText} />
          <Value label="Last confirmed" value={contSummary.lastSeenText} />
          {!demo && (
            <Value label="Stale timeout" value={contSummary.timeoutText} />
          )}
          <small>{contSummary.note}</small>
        </section>
        <Value
          label="Internet access"
          value={d.wan_drill ? "Outage drill" : "Unmeasured"}
        />
        <p>
          Device timestamps reflect the last sample. A working local gateway
          does not prove internet access or radio failover.
        </p>
        <div className="buttons">
          <a className="button" href={switchURL}>
            {demo ? "Use device data" : "Open isolated simulation"}
          </a>
          <a
            className="button"
            href={(kiosk ? "/?classic=1&" : "/kiosk?") + "mode=" + mode}
          >
            <Monitor aria-hidden="true" />
            {kiosk ? "Full console" : "Compact display"}
          </a>
          <a className="button" href="/?classic=1&mode=demo&tools=1">
            Engineering simulation
          </a>
        </div>
      </>,
    ],
    sos: [
      "Raise a local SOS?",
      <>
        <p>
          This opens a {demo ? "simulated" : "local"} incident for {d.room}. No
          external emergency service is contacted.
        </p>
        {lost && (
          <p role="alert">
            Gateway disconnected: wait for reconnection before raising an SOS.
          </p>
        )}
        <div className="buttons">
          <button type="button" onClick={close}>
            Cancel
          </button>
          <button
            type="button"
            className="sos"
            disabled={disabled}
            onClick={() =>
              act("breathenet/sos", {}, "response", "Local SOS raised.")
            }
          >
            Confirm SOS
          </button>
        </div>
      </>,
    ],
    resolve: [
      "Confirm the room check",
      <>
        <p>
          Resolve this incident only after staff have checked the room and
          completed their response. The timeline stays in local history.
        </p>
        {lost && (
          <p role="alert">
            Gateway disconnected: wait for reconnection before resolving.
          </p>
        )}
        <div className="buttons">
          <button type="button" onClick={close}>
            Cancel
          </button>
          <button
            type="button"
            className="primary"
            disabled={disabled || !active || modal !== "resolve/" + active?.id}
            onClick={() =>
              act(
                "response/incidents/" + active.id + "/resolve",
                { checked: true },
                "response",
                "Incident resolved after room check.",
              )
            }
          >
            Room checked · Resolve
          </button>
        </div>
      </>,
    ],
    drill: [
      "Run a simulation",
      <>
        <p>
          Choose a labelled test condition. No device readings or physical
          outputs change. Return to normal before resolving a hazard drill.
        </p>
        <div className="buttons">
          {scenarios.map(([scenario, name]) => (
            <button
              type="button"
              key={scenario}
              className={d.scenario === scenario ? "primary" : ""}
              disabled={disabled}
              onClick={() =>
                act(
                  "breathenet/simulate-hazard",
                  { scenario },
                  undefined,
                  "Simulation set to " + name + ".",
                )
              }
            >
              {name}
            </button>
          ))}
        </div>
        <p>
          The outage drill switches to local rules. It leaves the actual
          internet connection unchanged.
        </p>
        <button
          type="button"
          disabled={disabled}
          onClick={() =>
            act(
              "resilience/toggle",
              { offline: !d.wan_drill },
              undefined,
              d.wan_drill
                ? "Internet outage drill ended."
                : "Internet outage drill started.",
            )
          }
        >
          <WifiOff aria-hidden="true" />
          {d.wan_drill ? "End outage drill" : "Simulate internet loss"}
        </button>
      </>,
    ],
    report: [
      "Incident report",
      <Report
        key={modal}
        id={modal.split("/")[1]}
        revision={d.incidents.find((x) => modal.endsWith(x.id))?.status}
        lost={lost}
      />,
    ],
  };

  const latestTs = latestNodeTimestamp(d.nodes);
  const currentTabName = tabs.find((x) => x[0] === tab)?.[1] ?? "Ward overview";
  const dialog = dialogs[modalKind];
  const source = (
    <a
      className={"modeLink " + (demo ? "simulation" : "")}
      href={switchURL}
      title={demo ? "Switch to device mode" : "Open isolated simulation"}
    >
      {demo ? (
        <FlaskConical aria-hidden="true" />
      ) : (
        <Radio aria-hidden="true" />
      )}
      <span>{demo ? "Simulation" : "Device mode"}</span>
    </a>
  );
  const responseProps = {
    ...props,
    show: (m) => openModal(m === "resolve" ? "resolve/" + active?.id : m),
  };
  const brandMark = (
    <a className="wordmark" href="#ward">
      <svg viewBox="0 0 42 40" fill="none" aria-hidden="true">
        <rect x="2" y="2" width="38" height="36" rx="9" fill="#18181b" />
        <path d="M21 9 33 30H26.5L17.5 14.5Z" fill="#ffffff" />
        <path d="M16 17.5 9 30H15.5L19.2 23.2Z" fill="#a1a1aa" />
        <path d="M21 25 18.2 30H23.8Z" fill="#e4e4e7" />
      </svg>
      <span>
        <strong>TRIARCH</strong>
        {!kiosk && <small>Hospital ops</small>}
      </span>
    </a>
  );

  if (kiosk) {
    return (
      <div className="station compact">
        <a className="skipLink" href="#main-content">
          Skip to main content
        </a>
        <div
          className="srOnly"
          role="status"
          aria-live="polite"
          aria-atomic="true"
        >
          {announcement}
        </div>
        <header className="mast">
          <div className="rail">
            {brandMark}
            <div className="tools">
              {source}
              <button
                type="button"
                className="square"
                aria-label="Connections and tools"
                onClick={() => openModal("system")}
              >
                <Settings2 aria-hidden="true" />
              </button>
            </div>
          </div>
        </header>
        <main id="main-content" tabIndex={-1} className="wrap">
          {demo && liveSOS && (
            <a className="callout emergency" href="/?classic=1&mode=live#response">
              <span>
                <Siren aria-hidden="true" /> A device SOS is active. Open device
                response.
              </span>
              <ChevronRight aria-hidden="true" />
            </a>
          )}
          {lost && (
            <div role="alert" className="callout emergency">
              <span>
                <WifiOff aria-hidden="true" /> Gateway disconnected. Cached
                values are historical and write actions are disabled.
                Reconnecting…
              </span>
            </div>
          )}
          {demo && (
            <div className="callout">
              <span>
                Simulation · Isolated drill
                {d.wan_drill ? " · Internet outage drill" : ""}
              </span>
              <a href={switchURL}>Devices</a>
            </div>
          )}
          {!modal && notice}
          <section className={"kioskBody " + (lost ? "historical" : "")}>
            <div className="kioskPriority">
              <div className="kioskMeta">
                <strong>{d.room}</strong>
                <Tag
                  tone={
                    lost
                      ? "warn"
                      : active
                        ? active.status === "open"
                          ? "alarm"
                          : "warn"
                        : d.hazard.startsWith("CRITICAL")
                          ? "alarm"
                          : d.hazard === "OPTIMAL"
                            ? "ok"
                            : ""
                  }
                >
                  {active
                    ? `${REASONS[active.category] ?? "SOS"} · ${active.status}${
                        lost ? " (cached)" : ""
                      }`
                    : `${HAZARD_LABELS[d.hazard] ?? d.hazard}${
                        lost ? " (cached)" : ""
                      }`}
                </Tag>
              </div>
              {active ? (
                <div className="kioskActionRow">
                  <span className="kioskTimer">
                    Elapsed <Timer d={d} inc={active} lost={lost} />
                  </span>
                  <button
                    type="button"
                    className={active.status === "open" ? "sos" : "primary"}
                    disabled={disabled}
                    onClick={() =>
                      active.status === "open"
                        ? act(
                            "response/incidents/" + active.id + "/acknowledge",
                            {},
                            undefined,
                            "Incident acknowledged.",
                          )
                        : openModal("resolve/" + active.id)
                    }
                  >
                    {active.status === "open"
                      ? "Acknowledge SOS"
                      : "Check & resolve"}
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  className="sos kioskSosBtn"
                  disabled={disabled}
                  onClick={() => openModal("sos")}
                >
                  <Siren aria-hidden="true" />
                  Raise SOS
                </button>
              )}
            </div>
            <div className="lineup kioskSecondary">
              <span className="kioskReadings">
                {fmt(d.nodes[NODE_A].values.temp_c, " °C")} ·{" "}
                {fmt(d.nodes[NODE_A].values.rh_pct, "% RH")}
              </span>
              <div className="buttons">
                <button type="button" onClick={() => openModal("sensors")}>
                  Sensors
                </button>
                {demo && (
                  <button type="button" onClick={() => openModal("drill")}>
                    Drill
                  </button>
                )}
                <a className="button" href={"/?classic=1&mode=" + mode + "#response"}>
                  History
                </a>
              </div>
            </div>
          </section>
        </main>
        {dialog && (
          <Modal key={modalKind} title={dialog[0]} close={close}>
            {notice}
            {dialog[1]}
          </Modal>
        )}
      </div>
    );
  }

  return (
    <div className="station">
      <a className="skipLink" href="#main-content">
        Skip to main content
      </a>
      <div
        className="srOnly"
        role="status"
        aria-live="polite"
        aria-atomic="true"
      >
        {announcement}
      </div>
      <div className="shell">
        <aside className="sidebar" aria-label="Console sidebar">
          <div className="sideTop">{brandMark}</div>
          <div className="navGroup">
            <span className="navLabel">Dashboards</span>
            <nav aria-label="Main">
              {tabs.map(([id, name, I]) => (
                <a
                  key={id}
                  href={"#" + id}
                  aria-current={id === tab ? "page" : undefined}
                >
                  <I aria-hidden="true" />
                  <span>{name}</span>
                  {id === "response" && active && (
                    <span className="navSos" aria-label="Active SOS">
                      SOS
                    </span>
                  )}
                </a>
              ))}
            </nav>
          </div>
          <div className="navGroup sideTools">
            <span className="navLabel">Tools</span>
            <button
              type="button"
              className="sideNavBtn"
              onClick={() => openModal("sensors")}
            >
              <Activity aria-hidden="true" />
              <span>Sensor inventory</span>
            </button>
            <button
              type="button"
              className="sideNavBtn"
              onClick={() => openModal("system")}
            >
              <Settings2 aria-hidden="true" />
              <span>Connections</span>
            </button>
            <a className="sideLink" href={"/kiosk?mode=" + mode}>
              <Monitor aria-hidden="true" />
              <span>Compact kiosk</span>
            </a>
            <a className="sideLink" href={"/?mode=" + mode}>
              <LayoutDashboard aria-hidden="true" />
              <span>TRIARCH Command</span>
            </a>
          </div>
          <div className="sideFoot">
            <div className="sideCard">
              <div className="sideCardRow">
                <span
                  aria-hidden="true"
                  className={"dotStatus " + (lost ? "down" : "")}
                />
                <strong>{d.room}</strong>
              </div>
              <small>
                {lost ? "Gateway unavailable" : "Local gateway connected"}
              </small>
              <a className="button sideAction" href={switchURL}>
                {demo ? "Use device data" : "Open simulation"}
              </a>
            </div>
          </div>
        </aside>
        <header className="topBar">
          <div className="topLeft">
            <div className="topBrand">{brandMark}</div>
            <div className="topContext">
              <Tag tone={demo ? "warn" : "ok"}>
                {demo ? "Simulation" : "Device data"}
              </Tag>
              <span className="topMetaText">
                {d.room} ·{" "}
                {latestTs != null
                  ? (lost ? "Snapshot " : "Updated ") + stamp(latestTs)
                  : "Awaiting samples"}
              </span>
            </div>
          </div>
          <div className="tools">
            {source}
            <button
              type="button"
              className="square"
              aria-label="Connections and tools"
              onClick={() => openModal("system")}
            >
              <Settings2 aria-hidden="true" />
            </button>
          </div>
        </header>
        <main id="main-content" tabIndex={-1} className="wrap">
          {demo && liveSOS && (
            <a className="callout emergency" href="/?classic=1&mode=live#response">
              <span>
                <Siren aria-hidden="true" /> A device SOS is active. Open device
                response.
              </span>
              <ChevronRight aria-hidden="true" />
            </a>
          )}
          {lost && (
            <div role="alert" className="callout emergency">
              <span>
                <WifiOff aria-hidden="true" /> Gateway disconnected. Cached
                values are historical and write actions are disabled.
                Reconnecting…
              </span>
            </div>
          )}
          {demo && (
            <div className="callout">
              <span>
                Simulation · Generated test readings and isolated records
                {d.wan_drill ? " · Internet outage drill" : ""}
              </span>
              <a href={switchURL}>Return to devices</a>
            </div>
          )}
          {!modal && notice}
          <div className="pageTitle">
            <div>
              <div className="overline">Hospital operations</div>
              <h1>{currentTabName}</h1>
            </div>
            {actions}
          </div>
          {active && tab !== "response" && (
            <button
              type="button"
              className="callout emergency"
              onClick={() => go("response")}
            >
              <span>
                <BellRing aria-hidden="true" /> {d.room} ·{" "}
                {REASONS[active.category] ?? "Room alert"} · {active.status} ·{" "}
                {active.status === "open"
                  ? "Next: Acknowledge"
                  : "Next: Room check & resolve"}
              </span>
              <ChevronRight aria-hidden="true" />
            </button>
          )}
          {tab === "ward" ? (
            <Ward {...props} />
          ) : tab === "response" ? (
            <ResponsePage {...responseProps} />
          ) : (
            <Energy {...props} />
          )}
          <footer>
            <button
              type="button"
              className="textBtn"
              onClick={() => openModal("system")}
            >
              <span
                aria-hidden="true"
                className={"dotStatus " + (lost ? "down" : "")}
              />
              {lost ? "Gateway unavailable" : "Local gateway connected"}
            </button>
            <span>
              Prototype · No external dispatch or clinical monitoring
            </span>
          </footer>
        </main>
      </div>
      {dialog && (
        <Modal key={modalKind} title={dialog[0]} close={close}>
          {notice}
          {dialog[1]}
        </Modal>
      )}
    </div>
  );
}

export default function App() {
  if (demo && params.get("tools") === "1")
    return (
      <Suspense fallback={<p>Opening engineering tools…</p>}>
        <a className="backConsole" href="/?classic=1&mode=demo">
          Return to hospital console · Engineering simulation
        </a>
        <Engineering />
      </Suspense>
    );
  return <Console />;
}
