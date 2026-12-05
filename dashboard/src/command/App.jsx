import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import {
  Activity, AlertTriangle, ChevronRight, FlaskConical, Leaf, Map as MapIcon, MapPin, Monitor, Play, Radio, ShieldCheck,
  Siren, Sparkles, Wifi, WifiOff, Wind, Building2, Cpu, BookOpen,
  Radar as RadarIcon, Users, ListOrdered, Hourglass, Droplet, Pill, ScrollText,
} from "lucide-react";
import { api, demo, mode } from "./api";
import { useGateway } from "./useGateway";
import { Dialog, Loading, Logo, ToastProvider, useToast } from "./ui";
import { ago } from "./format";
import CityCommand from "./views/CityCommand";
import DemoGuide from "./DemoGuide";
import "./theme.css";
import "./city.css";
import "./map/map.css";
import "./views.css";

const BreatheNet = lazy(() => import("./views/BreatheNet"));
const Response = lazy(() => import("./views/Response"));
const Carbon = lazy(() => import("./views/Carbon"));
const Ledger = lazy(() => import("./views/Ledger"));
const Copilot = lazy(() => import("./views/Copilot"));
const Connectivity = lazy(() => import("./views/Connectivity"));
const Radar = lazy(() => import("./views/Radar"));
const Patients = lazy(() => import("./views/Patients"));
const Triage = lazy(() => import("./views/Triage"));
const GoldenHour = lazy(() => import("./views/GoldenHour"));
const BloodNetwork = lazy(() => import("./views/BloodNetwork"));
const Pharmacy = lazy(() => import("./views/Pharmacy"));
const Reports = lazy(() => import("./views/Reports"));

const NAV = [
  ["city", "City Command", MapIcon, "Command"],
  ["response", "Emergency Response", Siren, "Command"],
  ["radar", "GPS Radar", RadarIcon, "Command"],
  ["patients", "Patients", Users, "Care"],
  ["triage", "Triage Queue", ListOrdered, "Care"],
  ["golden", "Golden Hour Handoff", Hourglass, "Care"],
  ["blood", "Blood Bank Network", Droplet, "Resources"],
  ["pharmacy", "Pharmacy", Pill, "Resources"],
  ["air", "BreatheNet", Wind, "Systems"],
  ["link", "Failover & TinyML", Radio, "Systems"],
  ["carbon", "Energy evidence", Leaf, "Systems"],
  ["trust", "Trust & Ledger", ShieldCheck, "Systems"],
  ["reports", "AI Reports", ScrollText, "Intelligence"],
  ["copilot", "AI Copilot", Sparkles, "Intelligence"],
];
const SCENARIOS = [
  ["NORMAL", "Normal conditions"],
  ["STALE_AIR", "Poor air"],
  ["SMOKE", "Smoke alert"],
  ["ALCOHOL", "VOC spike · MQ3 fixture"],
  ["FIRE", "Flame alert"],
  ["RECOVERY", "Recovery"],
  ["WEAK_LINK", "Weak link"],
];
const route = () => NAV.find(([id]) => location.hash === "#" + id)?.[0] || "city";

function Shell() {
  const g = useGateway();
  const toast = useToast();
  const [view, setView] = useState(route);
  const [busy, setBusy] = useState(false);
  const [dialog, setDialog] = useState("");
  const [focus, setFocus] = useState({});
  const [guideDone, setGuideDone] = useState(() => new Set());
  const guard = useRef(false);

  useEffect(() => {
    const onHash = () => {
      setView(route());
      window.scrollTo(0, 0);
    };
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);
  const go = useCallback((v, opts) => {
    setFocus(opts && typeof opts === "object" ? opts : {});
    location.hash = v;
  }, []);
  const clearFocus = useCallback(() => setFocus({}), []);

  const act = useCallback(
    async (path, body, message) => {
      if (guard.current) return null;
      if (g.lost) {
        toast("The gateway is disconnected. Actions are paused.", "bad");
        return null;
      }
      guard.current = true;
      setBusy(true);
      try {
        const result = await api(path, body);
        if (message) toast(message);
        await g.reload();
        return result ?? true;
      } catch (e) {
        toast(e.message, "bad");
        g.reload();
        return null;
      } finally {
        guard.current = false;
        setBusy(false);
      }
    },
    [g, toast],
  );

  const ov = g.overview;
  const st = g.station;
  if (!ov || !st)
    return (
      <div className="cx-boot">
        <div>
          <Logo />
          {g.lost ? "Local gateway unavailable. Retrying…" : "Connecting to the local gateway…"}
          <div style={{ width: 220 }}>
            <Loading lines={2} />
          </div>
        </div>
      </div>
    );

  const room = ov.room;
  const incident = room.incident;
  const active = st.incidents?.find((x) => x.id === st.active_id);
  const nodesUp = ov.devices.filter((n) => n.status !== "OFFLINE").length;
  const switchHref = location.pathname + "?mode=" + (demo ? "live" : "demo") + location.hash;
  const title = NAV.find(([id]) => id === view)[1];
  const ctx = { ov, st, res: g.resources, continuity: g.continuity, lost: g.lost, act, busy, go, focus, clearFocus, setDialog, socket: g.socket, updatedAt: g.updatedAt };

  return (
    <div className="cx">
      <aside className="cx-side">
        <div className="cx-brand">
          <Logo />
          <div>
            <b>REsq-mesh</b>
            <small>Emergency command · TRIARCH</small>
          </div>
        </div>
        <nav className="cx-nav" aria-label="Main">
          {NAV.map(([id, name, I, group], i) => (
            <div key={id} className="cx-navitem">
              {group !== NAV[i - 1]?.[3] && <div className="cx-navlabel">{group}</div>}
              <button aria-current={view === id ? "page" : undefined} onClick={() => go(id)} title={name}>
                <I />
                <span className="lbl">{name.replace("Emergency ", "").replace("Trust & ", "").replace(" Handoff", "").replace(" Network", "")}</span>
                {id === "response" && incident && <span className="count">SOS</span>}
              </button>
            </div>
          ))}
        </nav>
        <div className="cx-sidefoot">
          <a className="btn btn-ghost" href={"/" + (demo ? "?mode=demo" : "")} title="REsq-mesh Clinical Console">
            <Activity />
            <span className="lbl">REsq-mesh UI</span>
          </a>
          <a className="btn btn-ghost" href={"/kiosk?mode=" + mode} title="Compact display">
            <Monitor />
            <span className="lbl">Compact display</span>
          </a>
          <a className="btn btn-ghost" href={"/?classic=1&mode=" + mode} title="Hospital console">
            <Building2 />
            <span className="lbl">Hospital console</span>
          </a>
          <div className="cx-site">
            <span>
              <MapPin />
            </span>
            <div>
              RR Nagar
              <small>Bengaluru · Room A</small>
            </div>
          </div>
        </div>
      </aside>

      <div className="cx-main">
        <header className="cx-top">
          <div>
            <div className="crumb">
              <MapPin /> RR Nagar · Bengaluru <ChevronRight /> {demo ? "Simulation" : "Device data"}
            </div>
            <h1>{title}</h1>
          </div>
          <div className="cx-chips">
            <span className="cx-chip" title={g.updatedAt ? "Last update " + ago(g.updatedAt) : ""}>
              <span className={"cx-dot " + (g.lost ? "bad" : "ok live")} />
              {g.lost ? "Gateway lost" : "Gateway"}
            </span>
            <span className="cx-chip hide-sm" title="Real-time event stream">
              <Radio />
              {g.socket === "open" ? "Live" : g.socket === "connecting" ? "Connecting" : "Polling"}
            </span>
            <button className="cx-chip hide-sm" onClick={() => go("air")} title="ESP32 nodes reporting">
              <Activity />
              Nodes {nodesUp}/2
            </button>
            {!demo && (
              <span className="cx-chip hide-sm" title="NXP heartbeat monitor">
                <Cpu />
                NXP {g.continuity?.status === "reporting" ? "reporting" : g.continuity?.status === "stale" ? "stale" : "unavailable"}
              </span>
            )}
            <button className="cx-chip hide-sm" onClick={() => go("trust")} title="Hash-chain verification">
              <span className={"cx-dot " + (ov.ledger.valid ? "ok" : "bad")} />
              {ov.ledger.valid ? "Ledger intact" : "Ledger check failed"}
            </button>
            {room.offline && (
              <span className="cx-chip" style={{ color: "var(--amber)" }}>
                <WifiOff />
                WAN drill
              </span>
            )}
            <a className={"cx-chip " + (demo ? "cx-mode" : "")} href={switchHref} title={demo ? "Switch to device data" : "Open the isolated simulation"}>
              <FlaskConical />
              {demo ? "Simulation" : "Device mode"}
            </a>
            <button className="btn-sm hide-sm" onClick={() => setDialog("guide")} title="90-second demo guide">
              <BookOpen />
              Guide
            </button>
            {demo && (
              <button className="btn-sm" onClick={() => setDialog("drill")}>
                <Play />
                Run drill
              </button>
            )}
            <button className="btn-danger btn-sm" disabled={g.lost} onClick={() => (incident ? go("response") : setDialog("sos"))}>
              <Siren />
              {incident ? "View SOS" : "Raise SOS"}
            </button>
          </div>
        </header>

        <main className="cx-content">
          {g.lost && (
            <div className="cx-banner warn" role="alert">
              <WifiOff />
              <span className="grow">
                <b>Gateway disconnected.</b> Showing the last snapshot from {ago(g.updatedAt)}. Actions are paused while reconnecting.
              </span>
            </div>
          )}
          {incident && view !== "response" && (
            <button className="cx-banner alarm" style={{ cursor: "pointer", textAlign: "left", height: "auto", width: "100%" }} onClick={() => go("response")}>
              <Siren />
              <span className="grow">
                <b>Active SOS · Room A.</b> {active ? (active.status === "open" ? "Waiting for staff acknowledgement." : "Acknowledged. Room check pending.") : "Open Response for the timeline."}
              </span>
              <ChevronRight />
            </button>
          )}
          {demo && (
            <div className="cx-banner" style={{ borderStyle: "dashed", borderColor: "rgba(251,191,36,.35)" }}>
              <FlaskConical style={{ color: "var(--amber)" }} />
              <span className="grow cx-muted">
                Simulation. Readings, stock, capacity, fleet and dispatch here are isolated drill data, never device measurements.
              </span>
            </div>
          )}
          {view === "city" ? (
            <CityCommand data={g.resources} act={act} busy={busy} go={go} />
          ) : (
            <Suspense fallback={<Loading lines={6} />}>
              {view === "air" && <BreatheNet {...ctx} />}
              {view === "response" && <Response {...ctx} />}
              {view === "carbon" && <Carbon {...ctx} />}
              {view === "trust" && <Ledger {...ctx} />}
              {view === "copilot" && <Copilot {...ctx} />}
              {view === "link" && <Connectivity {...ctx} />}
              {view === "radar" && <Radar {...ctx} />}
              {view === "patients" && <Patients {...ctx} />}
              {view === "triage" && <Triage {...ctx} />}
              {view === "golden" && <GoldenHour {...ctx} />}
              {view === "blood" && <BloodNetwork {...ctx} />}
              {view === "pharmacy" && <Pharmacy {...ctx} />}
              {view === "reports" && <Reports {...ctx} />}
            </Suspense>
          )}
        </main>
      </div>

      {dialog === "sos" && (
        <Dialog title="Raise a local SOS?" onClose={() => setDialog("")}>
          <p className="cx-muted">
            This opens a {demo ? "simulated" : "local"} incident for Room A on this gateway. No external emergency service is contacted.
          </p>
          <div className="cx-split end">
            <button onClick={() => setDialog("")}>Cancel</button>
            <button
              className="btn-danger"
              disabled={busy}
              onClick={async () => {
                setDialog("");
                if (await act("breathenet/sos", {}, "SOS raised for Room A")) go("response");
              }}
            >
              <Siren />
              Confirm SOS
            </button>
          </div>
        </Dialog>
      )}
      {dialog === "guide" && (
        <Dialog title="90-second demo guide" onClose={() => setDialog("")}>
          <DemoGuide go={go} act={act} busy={busy} close={() => setDialog("")} done={guideDone} setDone={setGuideDone} />
        </Dialog>
      )}
      {dialog === "drill" && (
        <Dialog title="Run a drill" onClose={() => setDialog("")}>
          <p className="cx-muted">Choose a labelled test condition. Only the isolated simulation changes. Return to normal before resolving a hazard drill.</p>
          <div className="cx-drills">
            {SCENARIOS.map(([s, name]) => (
              <button key={s} className={room.scenario === s ? "on" : ""} disabled={busy} onClick={() => act("breathenet/simulate-hazard", { scenario: s }, "Drill: " + name)}>
                {name}
              </button>
            ))}
          </div>
          <div className="cx-split">
            <button disabled={busy} onClick={() => act("resilience/toggle", { offline: !room.offline }, room.offline ? "WAN drill ended" : "WAN loss drill started")}>
              {room.offline ? <Wifi /> : <WifiOff />}
              {room.offline ? "End WAN drill" : "Simulate WAN loss"}
            </button>
            <button disabled={busy} onClick={() => act("demo/reconnect", {}, "Replayed a queued batch with a duplicate")}>
              <AlertTriangle />
              Replay offline queue
            </button>
          </div>
        </Dialog>
      )}
    </div>
  );
}

export default function CommandApp() {
  return (
    <ToastProvider>
      <Shell />
    </ToastProvider>
  );
}
