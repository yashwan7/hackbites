import { useCallback, useEffect, useRef, useState } from "react";
import {
  Map,
  Wind,
  Siren,
  Leaf,
  ShieldCheck,
  Activity,
  FlaskConical,
  MapPin,
  Wifi,
  WifiOff,
  Sparkles,
  X,
  Monitor,
  Building2,
  Ambulance,
  HeartPulse,
  Fan,
  Blinds,
  ChevronRight,
  Play,
  TriangleAlert,
} from "lucide-react";
import CityMap, { resources } from "./components/CityMap";
import { Response, Carbon, Trust, Copilot } from "./components/Desks";
import { fmt, words, Panel, Metric, Row, Pill, when } from "./components/ui";

const tabs = [
  ["City command", Map, "city"],
  ["BreatheNet live", Wind, "air"],
  ["Emergency response", HeartPulse, "response"],
  ["Carbon desk", Leaf, "carbon"],
  ["Trust & ledger", ShieldCheck, "trust"],
];
const scenarios = [
  ["NORMAL", "Normal"],
  ["STALE_AIR", "Poor air"],
  ["SMOKE", "Smoke"],
  ["ALCOHOL", "VOC spike"],
  ["FIRE", "Flame"],
  ["RECOVERY", "Recovery"],
];
const kiosk = location.pathname === "/kiosk";
function Logo() {
  return (
    <div className="logo">
      <svg viewBox="0 0 42 40" fill="none" aria-hidden="true">
        <path d="M21 3 39 35H29L16 12Z" fill="#5af2d1" />
        <path d="M14 16 3 35H13L19 25Z" fill="#2cbab4" />
        <path d="M20.8 28 17 35H25Z" fill="#b5ffec" />
      </svg>
      TRIARCH
    </div>
  );
}
function Gauge({ s, large = false }) {
  const color = s.hazard_state.startsWith("CRITICAL")
    ? "#ff697c"
    : s.score == null
      ? "#889cb3"
      : s.score < 35
        ? "#ff697c"
        : s.score < 70
          ? "#ffbc69"
          : "#51dec0";
  return (
    <div
      className={"gauge " + (large ? "large" : "")}
      title={
        "Score penalties including acoustic contribution · " +
        Object.entries(s.penalties || {})
          .map(([k, v]) => k + " " + fmt(v, 1))
          .join(" · ")
      }
    >
      <svg viewBox="0 0 120 120">
        <circle cx="60" cy="60" r="51" stroke="#263445" />
        <circle
          cx="60"
          cy="60"
          r="51"
          stroke={color}
          strokeLinecap="round"
          strokeDasharray={(s.score || 0) * 3.204 + " 321"}
          transform="rotate(-90 60 60)"
        />
      </svg>
      <strong>{fmt(s.score, 0)}</strong>
      <small>/ 100</small>
    </div>
  );
}
function Health({ d, go }) {
  const s = d.room,
    a = s.nodes.node_breathe_1 || {},
    b = s.nodes.node_breathe_2 || {};
  return (
    <Panel
      title="Building health"
      action={
        <button
          className="icon"
          aria-label="Open BreatheNet"
          onClick={() => go(1)}
        >
          <ChevronRight />
        </button>
      }
    >
      <div className="health">
        <Gauge s={s} />
        <div>
          <h3>Room A</h3>
          <p>
            BreatheNet ·{" "}
            {s.source === "simulated" ? "Demo building" : "Local building"}
          </p>
          <Pill tone={tone(s)}>{words(s.hazard_state)}</Pill>
        </div>
      </div>
      <Row label="Temperature" value={fmt(a.temp_c, 1) + " °C"} />
      <Row label="Humidity" value={fmt(a.rh_pct, 0) + " %"} />
      <Row label="Power draw" value={fmt(d.carbon.power_w, 1) + " W"} />
      <Row
        label="Fan feedback"
        value={
          b.fan_actual == null ? "Unknown" : b.fan_actual ? "Running" : "Off"
        }
      />
    </Panel>
  );
}
function tone(s) {
  return s.hazard_state.startsWith("CRITICAL")
    ? "red"
    : s.hazard_state === "OPTIMAL"
      ? "green"
      : "amber";
}
function City({ d, go }) {
  const s = d.room,
    inc = s.incident,
    { hospitals, units, banks } = resources(d);
  const available = units.filter(
    (u) =>
      !u.stale_gps &&
      !["OFFLINE", "TRANSPORTING", "ACCEPTED", "EN ROUTE", "ON SCENE"].includes(
        u.status,
      ) &&
      u.assignment_state !== "ASSIGNED",
  );
  const near = inc ? banks.find((b) => b.units > 0) : banks[0];
  return (
    <>
      <div className="metrics">
        <Metric
          icon={Building2}
          label="Monitored buildings"
          value={s.score == null ? 0 : 1}
          note="RR Nagar sector"
        />
        <Metric
          icon={Siren}
          color="red"
          label="Open SOS"
          value={inc ? 1 : 0}
          note={
            inc
              ? inc.ack_at
                ? "Acknowledged"
                : "Response needed"
              : "No active incidents"
          }
        />
        <Metric
          icon={Ambulance}
          color="blue"
          label="Response units"
          value={available.length}
          suffix={" / " + units.length}
          note="Demo units available"
        />
        <Metric
          icon={Leaf}
          color="lime"
          label="CO₂e avoided"
          value={fmt(d.carbon.co2_avoided_kg * 1000, 2)}
          suffix=" g"
          note="Estimated savings"
        />
      </div>
      <div className="cityGrid">
        <CityMap d={d} onSOS={() => go(2)} />
        <div className="stack">
          <Health d={d} go={go} />
          <Panel
            title="Response network"
            action={
              <button
                className="icon"
                aria-label="Open emergency response"
                onClick={() => go(2)}
              >
                <ChevronRight />
              </button>
            }
          >
            <Row
              label="Nearest hospital"
              value={hospitals[0]?.eta_mins + " min"}
            />
            <p>{hospitals[0]?.name}</p>
            <Row
              label={
                inc?.blood_group
                  ? "Badge group " + inc.blood_group
                  : "Nearby blood bank"
              }
              value={near ? near.units + " units" : "No match"}
            />
            <p>{near?.name}</p>
            <small>Simulated availability and travel times</small>
          </Panel>
        </div>
      </div>
      <Panel
        title="Recent activity"
        action={
          <button className="link" onClick={() => go(4)}>
            View ledger
          </button>
        }
      >
        {d.events.slice(0, 4).map((e) => (
          <Row
            key={e.id}
            label={
              <>
                <Activity />
                {words(e.kind)}
              </>
            }
            value={when(e.ts)}
          />
        ))}
        {!d.events.length && <p>Waiting for the first gateway event.</p>}
      </Panel>
    </>
  );
}
function Controls({ d, act, compact = false }) {
  const s = d.room,
    c = s.cmd;
  const change = (patch) => act("breathenet/control", patch);
  return (
    <>
      <button
        disabled={c.hold}
        onClick={() => change({ fan_relay: c.fan_relay ? 0 : 1 })}
      >
        <Fan />
        Fan {c.fan_relay ? "on" : "off"}
      </button>
      <button
        disabled={c.hold}
        onClick={() => change({ servo_angle: c.servo_angle ? 0 : 90 })}
      >
        <Blinds />
        Shade {c.servo_angle}°
      </button>
      {!compact && (
        <>
          <label className="range">
            Shade angle{" "}
            <input
              type="range"
              min="0"
              max="90"
              defaultValue={c.servo_angle}
              key={c.servo_angle}
              disabled={c.hold}
              onPointerUp={(e) =>
                change({ servo_angle: +e.currentTarget.value })
              }
              onKeyUp={(e) => change({ servo_angle: +e.currentTarget.value })}
            />
          </label>
          <button onClick={() => change({ auto_mode: true })}>
            Resume automatic control
          </button>
          <button
            onClick={() =>
              act(
                "breathenet/calibrate",
                {},
                "Baseline saved for the next sample",
              )
            }
          >
            Calibrate baseline
          </button>
        </>
      )}
    </>
  );
}
function Badge({ d, act, demo }) {
  const s = d.room;
  return (
    <>
      <p>
        {s.badge
          ? words(s.badge.action) +
            " · " +
            (s.badge.blood_group || s.badge.full_name)
          : "No badge scanned"}
      </p>
      {demo ? (
        <div className="actions">
          <button onClick={() => act("breathenet/rfid-scan", { uid: "A001" })}>
            Tap resident · O+
          </button>
          <button
            disabled={!s.incident}
            onClick={() =>
              act("breathenet/rfid-scan", {
                uid: "B002",
                reset: !!s.incident?.ack_at,
              })
            }
          >
            {s.incident?.ack_at ? "Reset alarm" : "Acknowledge as warden"}
          </button>
        </div>
      ) : (
        <p>Badge scans require a provisioned reader.</p>
      )}
      {s.incident?.ack_at && (
        <p>
          Acknowledged in {fmt(s.incident.response_time_s, 1)} s. Clear critical
          readings before a second warden tap resets the alarm.
        </p>
      )}
    </>
  );
}
function Air(props) {
  const { d } = props,
    s = d.room,
    a = s.nodes.node_breathe_1 || {},
    b = s.nodes.node_breathe_2 || {},
    c = d.carbon;
  return (
    <div className="two">
      <Panel
        title="Room air & safety"
        action={<Pill tone={tone(s)}>{words(s.hazard_state)}</Pill>}
      >
        <Gauge s={s} large />
        <p>
          Room A · Relative sensor score. Hover over the ring for penalty
          details.
        </p>
        <svg
          className="trend"
          viewBox="0 0 300 72"
          preserveAspectRatio="none"
          aria-label="Recent room scores"
        >
          <path d="M0 25H300" stroke="#526172" strokeDasharray="4 4" />
          <polyline
            points={d.history
              .map((p, i) =>
                p.score == null
                  ? ""
                  : (i * 300) / Math.max(1, d.history.length - 1) +
                    "," +
                    (67 - p.score * 0.6),
              )
              .join(" ")}
            fill="none"
            stroke="#51dec0"
            strokeWidth="2"
          />
        </svg>
        <small>Last {d.history.length} samples · dashed line marks 70</small>
      </Panel>
      <Panel title="Sensor readings">
        <Row label="Air · MQ135" value={fmt(a.mq135, 0) + " raw"} />
        <Row label="VOC · MQ3" value={fmt(b.mq3, 0) + " raw"} />
        <Row
          label="Temperature / humidity"
          value={fmt(a.temp_c, 1) + " °C / " + fmt(a.rh_pct, 0) + "%"}
        />
        <Row
          label="Flame input"
          value={a.flame == null ? "Unknown" : a.flame ? "Triggered" : "Clear"}
        />
        <Row label="Daylight" value={fmt(a.ldr_pct, 0) + "%"} />
        <Row
          label="Load"
          value={fmt(c.power_w, 2) + " W · " + fmt(b.current_a, 3) + " A"}
        />
      </Panel>
      <Panel
        title="Room controls"
        action={
          <Pill>
            {s.cmd.hold ? "Held" : s.cmd.auto_mode ? "Automatic" : "Manual"}
          </Pill>
        }
      >
        <p>Buttons show requested states. Tap to toggle.</p>
        <div className="actions">
          <Controls {...props} />
        </div>
        <p>
          Reported fan{" "}
          {b.fan_actual == null ? "unknown" : b.fan_actual ? "on" : "off"} ·
          shade {fmt(a.servo_actual, 0)}°
        </p>
      </Panel>
      <Panel title="Emergency badge">
        <Badge {...props} />
      </Panel>
      <Panel title="Estimated impact">
        <Row label="Energy saved" value={fmt(c.kwh_saved, 6) + " kWh"} />
        <Row label="CO₂e avoided" value={fmt(c.co2_avoided_kg, 6) + " kg"} />
        <Row
          label="Derived mitigation"
          value={fmt(c.derived_mitigation_hours, 5) + " occupant-hours"}
        />
        <p>
          Counts improving readings during automated mitigation for{" "}
          {c.occupants} assumed occupants. This cannot establish avoided
          exposure.
        </p>
      </Panel>
    </div>
  );
}
function Kiosk(props) {
  const { d, sos, demo, error } = props,
    s = d.room,
    a = s.nodes.node_breathe_1 || {},
    b = s.nodes.node_breathe_2 || {},
    [badge, set] = useState(false);
  return (
    <main className="kiosk">
      <header>
        <strong>{fmt(s.score, 0)}</strong>
        <span>
          {incLabel(s)}
          <small>
            {demo ? "SIMULATION" : "LOCAL"} ·{" "}
            {d.ledger.valid ? "Ledger OK" : "Check ledger"}
          </small>
        </span>
      </header>
      {error && <small role="alert">{error}</small>}
      <div className="tiles">
        {[
          ["Air / VOC", fmt(a.mq135, 0) + " / " + fmt(b.mq3, 0)],
          ["Temp / RH", fmt(a.temp_c, 0) + "° / " + fmt(a.rh_pct, 0) + "%"],
          ["Power", fmt(d.carbon.power_w, 1) + " W"],
          ["Demo credits", fmt(d.wallet.available, 4)],
        ].map(([k, v]) => (
          <div key={k}>
            <small>{k}</small>
            {v}
          </div>
        ))}
      </div>
      <footer>
        <Controls {...props} compact />
        <button className="danger" onClick={sos}>
          SOS
        </button>
        <button onClick={() => set(true)}>RFID</button>
      </footer>
      {badge && (
        <div className="kBadge">
          <button onClick={() => set(false)}>Close</button>
          <Badge {...props} />
          <a href={"/?mode=" + (demo ? "demo" : "live")}>Dashboard</a>
        </div>
      )}
    </main>
  );
}
function incLabel(s) {
  return (s.incident ? "SOS · " : "") + words(s.hazard_state);
}
async function request(path, demo, body) {
  const r = await fetch("/api/" + path + "?demo=" + (demo ? 1 : 0), {
    method: body === undefined ? "GET" : "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(8000),
  });
  if (!r.ok) {
    const data = await r.json().catch(() => ({}));
    throw Error(
      typeof data.detail === "string"
        ? data.detail
        : data.detail?.[0]?.msg || "Gateway error " + r.status,
    );
  }
  return r.json();
}
export default function App() {
  const [demo] = useState(
      new URLSearchParams(location.search).get("mode") !== "live",
    ),
    [tab, setTab] = useState(
      Math.max(
        0,
        tabs.findIndex((t) => "#" + t[2] === location.hash),
      ),
    ),
    [d, set] = useState(null),
    [error, err] = useState(""),
    [lost, disconnect] = useState(false),
    [drawer, open] = useState(false),
    [drill, show] = useState(false),
    [confirm, confirmSOS] = useState(false),
    [notice, note] = useState(""),
    [busy, lock] = useState(false),
    [liveAlarm, alertLive] = useState(false);
  const seq = useRef(0);
  const refresh = useCallback(async () => {
    const n = ++seq.current;
    try {
      const v = await request("overview", demo);
      if (n === seq.current) {
        set(v);
        disconnect(false);
      }
    } catch {
      if (n === seq.current) disconnect(true);
    }
  }, [demo]);
  useEffect(() => {
    let active = true,
      ws,
      timer;
    const poll = async () => {
      try {
        if (demo) {
          await request("demo/tick", true, {});
          const live = await request("breathenet/status", false);
          if (active) alertLive(!!live.incident);
        }
      } catch {}
      if (active) refresh();
    };
    poll();
    const interval = setInterval(poll, 5000);
    function connect() {
      ws = new WebSocket(
        (location.protocol === "https:" ? "wss://" : "ws://") +
          location.host +
          "/ws",
      );
      ws.onmessage = (e) => {
        if (
          e.data.includes("TELEMETRY_TICK") ||
          e.data.includes("CAPACITY_UPDATE") ||
          e.data.includes("BLOODBANK_UPDATE")
        )
          refresh();
      };
      ws.onclose = () => {
        if (active) timer = setTimeout(connect, 2500);
      };
    }
    connect();
    return () => {
      active = false;
      clearInterval(interval);
      clearTimeout(timer);
      ws.close();
      seq.current++;
    };
  }, [demo, refresh]);
  useEffect(() => {
    const hash = () =>
      setTab(
        Math.max(
          0,
          tabs.findIndex((t) => "#" + t[2] === location.hash),
        ),
      );
    window.addEventListener("hashchange", hash);
    return () => window.removeEventListener("hashchange", hash);
  }, []);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => note(""), 4500);
    return () => clearTimeout(timer);
  }, [notice]);
  const go = (i) => {
    location.hash = tabs[i][2];
    setTab(i);
    window.scrollTo(0, 0);
  };
  const changeMode = () => location.assign("/?mode=live");
  async function act(path, body, message) {
    if (busy) return;
    lock(true);
    err("");
    try {
      const result = await request(path, demo, body);
      await refresh();
      if (message) note(message);
      return result;
    } catch (e) {
      err(e.message);
    } finally {
      lock(false);
    }
  }
  if (!d)
    return (
      <main className="loading">
        <Logo />
        <p>
          {lost
            ? "Gateway unavailable. Reconnecting…"
            : "Connecting to the local gateway…"}
        </p>
      </main>
    );
  const s = d.room,
    inc = s.incident;
  const props = {
    d,
    demo,
    act,
    go,
    sos: () => confirmSOS(true),
    error: lost ? "Disconnected · readings frozen" : error,
    Badge,
  };
  const dialog = confirm && (
    <div className="scrim">
      <div role="dialog" aria-modal="true" className="dialog">
        <h2>Raise a local SOS?</h2>
        <p>
          {demo
            ? "This creates a simulated incident."
            : "This records an incident on the gateway."}{" "}
          No emergency service will be contacted.
        </p>
        <div className="actions">
          <button onClick={() => confirmSOS(false)}>Cancel</button>
          <button
            className="danger"
            disabled={busy || lost}
            onClick={async () => {
              confirmSOS(false);
              if ((await act("breathenet/sos", {})) && !kiosk) go(2);
            }}
          >
            Raise SOS
          </button>
        </div>
      </div>
    </div>
  );
  if (kiosk)
    return (
      <>
        <Kiosk {...props} />
        {dialog}
      </>
    );
  const View = [City, Air, Response, Carbon, Trust][tab];
  return (
    <div className="shell">
      <aside>
        <div className="brandRow">
          <Logo />
          <a
            className="mobileKiosk"
            href={"/kiosk?mode=" + (demo ? "demo" : "live")}
          >
            <Monitor /> Kiosk
          </a>
        </div>
        <small className="eyebrow">WORKSPACE</small>
        <nav>
          {tabs.map(([name, I], i) => (
            <button
              key={name}
              aria-current={tab === i ? "page" : undefined}
              onClick={() => go(i)}
              aria-label={name}
            >
              <I />
              <span className="fullNav">{name}</span>
              <span className="shortNav">
                {["City", "Air", "Response", "Carbon", "Trust"][i]}
              </span>
              {i === 2 && inc && <b className="dot" />}
            </button>
          ))}
        </nav>
        <div className="sideFoot">
          <button onClick={() => open(true)}>
            <Sparkles />
            TRIARCH Copilot
          </button>
          <a href={"/kiosk?mode=" + (demo ? "demo" : "live")}>
            <Monitor />
            Kiosk display
          </a>
          <div className="site">
            <span>
              <Building2 />
            </span>
            <div>
              RR Nagar<small>Bengaluru · Room A</small>
            </div>
          </div>
        </div>
      </aside>
      <div className="workspace">
        <header className="top">
          <div className="connections">
            <button
              className="link"
              title="Toggle simulated internet loss"
              onClick={() => act("resilience/toggle", { offline: !s.offline })}
            >
              {s.offline ? <WifiOff /> : <Wifi />}
              {s.offline ? "WAN loss drill" : "Local mesh"}
            </button>
            <span className={lost ? "red" : "green"}>● Gateway</span>
            {d.devices.map((n, i) => (
              <span
                key={n.node}
                title={n.status + " · sequence " + (n.last_seq ?? "—")}
                className={n.status === "OFFLINE" ? "muted" : "green"}
              >
                ● Node {i + 1}
              </span>
            ))}
            <button className="link" onClick={() => go(4)}>
              <ShieldCheck />
              {d.ledger.valid ? "Ledger intact" : "Check ledger"}
            </button>
          </div>
          <button
            className={"mode " + (demo ? "amber" : "")}
            title="Switch between isolated demo and device data"
            onClick={changeMode}
          >
            <FlaskConical />
            {demo ? "Simulation" : "Device mode"}
          </button>
        </header>
        <main className="content">
          <div className="heading">
            <div>
              <div className="eyebrow">
                <MapPin /> KORAMANGALA · BENGALURU
              </div>
              <h1>{tabs[tab][0]}</h1>
            </div>
            <div className="actions">
              {demo && (
                <button aria-expanded={drill} onClick={() => show(!drill)}>
                  <Play />
                  Run drill
                </button>
              )}
              <button className="danger" onClick={props.sos}>
                <Siren />
                Raise SOS
              </button>
            </div>
          </div>
          {demo && liveAlarm && (
            <button className="danger" onClick={changeMode}>
              Device SOS active · Open device mode
            </button>
          )}
          {props.error && (
            <div role="alert" className="banner">
              <TriangleAlert />
              {props.error}
              <button onClick={() => err("")} aria-label="Dismiss">
                <X />
              </button>
            </div>
          )}
          {notice && (
            <div role="status" className="notice">
              {notice}
            </div>
          )}
          {drill && demo && (
            <Panel
              title="Simulate room conditions"
              action={
                <button
                  className="icon"
                  onClick={() => show(false)}
                  aria-label="Close drills"
                >
                  <X />
                </button>
              }
            >
              <div className="actions">
                {scenarios.map(([scenario, name]) => (
                  <button
                    disabled={busy}
                    className={s.scenario === scenario ? "selected" : ""}
                    key={scenario}
                    onClick={() =>
                      act("breathenet/simulate-hazard", { scenario })
                    }
                  >
                    {name}
                  </button>
                ))}
                <button
                  onClick={() =>
                    act("resilience/toggle", { offline: !s.offline })
                  }
                >
                  {s.offline ? "End WAN drill" : "Simulate WAN loss"}
                </button>
              </div>
              <p>
                All drill readings, badges, credits and dispatches stay in the
                simulation. Return to Normal, then use the warden badge in
                Emergency response to acknowledge and reset.
              </p>
            </Panel>
          )}
          {inc && (
            <div className="banner">
              <Siren />
              <strong>
                {inc.capsule.patient_name} ·{" "}
                {inc.ack_at ? "Acknowledged" : "Open SOS"}
              </strong>
              <button onClick={() => go(2)}>View response</button>
            </div>
          )}
          <View key={String(demo)} {...props} />
          <footer className="disclaimer">
            {demo
              ? "Simulation · Generated readings"
              : "Device mode · Prototype"}{" "}
            · Response resources are sample data. No external dispatch or
            certified offsets.
          </footer>
        </main>
      </div>
      <button
        className="float"
        onClick={() => open(true)}
        aria-label="Ask TRIARCH Copilot"
      >
        <Sparkles />
        Copilot
      </button>
      {drawer && <Copilot {...props} close={() => open(false)} busy={busy} />}
      {dialog}
    </div>
  );
}
