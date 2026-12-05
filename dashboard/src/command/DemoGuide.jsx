import { CheckCircle2, Circle, Play } from "lucide-react";
import { demo } from "./api";

// 60–90 second REsq-mesh operational demo (docs/DEMO_90S.md). Drill steps run only in the simulation.
const STEPS = [
  { t: "0:00", title: "Healthy nodes, NXP & TinyML", say: "Node A and Node B report signed packets; the NXP FRDM-MCXN236 heartbeat and six link metrics are live.", view: "link" },
  { t: "0:10", title: "Smoke alert opens an SOS", say: "A labelled smoke drill crosses the room rule twice and opens a local SOS capsule.", view: "response", run: ["breathenet/simulate-hazard", { scenario: "SMOKE" }, "Drill: smoke alert"], demoOnly: true },
  { t: "0:18", title: "GPS Radar & fleet offer", say: "Inspect bearing, distance and ETA of units relative to the open SOS and nearest hospitals.", view: "radar" },
  { t: "0:28", title: "Harm-ranked triage queue", say: "Priority = severity x time sensitivity / hours to care, with every vital & flag contribution shown.", view: "triage" },
  { t: "0:38", title: "Golden-hour handoff", say: "Check pre-departure vitals, transport margin and sign a hash-chained SBAR handoff packet.", view: "golden" },
  { t: "0:48", title: "Blood network & pharmacy", say: "Crossmatch O- / compatible blood groups, FEFO expiry and active incident pharmacy stock.", view: "blood" },
  { t: "0:58", title: "WAN loss & offline replay", say: "Start the WAN drill and replay queued batches cleanly with zero duplicate records.", view: "link", run: ["resilience/toggle", { offline: true }, "WAN loss drill started"], demoOnly: true },
  { t: "1:08", title: "Fan relay & ACS712 feedback", say: "Command the exhaust fan on and verify measured current rather than assumption.", view: "air", run: ["breathenet/control", { auto_mode: false, fan_relay: 1 }, "Fan relay commanded ON"], demoOnly: true },
  { t: "1:18", title: "Ground-truth AI & indic reports", say: "Generate a deterministic/Ollama report anchored strictly to gateway ledger facts.", view: "reports" },
  { t: "1:28", title: "Room check, resolve & restore", say: "Return to normal conditions, inspect hash-chain integrity, and end the WAN drill.", view: "trust", run: ["resilience/toggle", { offline: false }, "WAN drill ended"], demoOnly: true },
];

export default function DemoGuide({ go, act, busy, close, done, setDone }) {
  return (
    <>
      <p className="cx-muted">
        Follow the steps in order. {demo ? "Actions run only in the isolated simulation." : "Open the Simulation to use the drill steps."}
      </p>
      <ol className="cx-guide">
        {STEPS.map((s, i) => (
          <li key={i} className={done.has(i) ? "done" : ""}>
            {done.has(i) ? <CheckCircle2 /> : <Circle />}
            <div className="grow">
              <b>
                <span className="cx-faint tnum">{s.t}</span> {s.title}
              </b>
              <small>{s.say}</small>
            </div>
            <button
              className="btn-sm"
              disabled={busy || (s.demoOnly && !demo)}
              onClick={async () => {
                if (s.run && !(await act(...s.run))) return;
                go(s.view);
                setDone(new Set([...done, i]));
                close();
              }}
            >
              <Play />
              {s.run ? "Run" : "Open"}
            </button>
          </li>
        ))}
      </ol>
    </>
  );
}
