import { Blinds, Cpu, Droplets, Fan, Flame, Gauge, History, RotateCcw, Sun, Thermometer, Volume2, Wind, Zap, BadgeCheck, CircleDot } from "lucide-react";
import { Badge, Card, Empty, Row, Source, Stat } from "../ui";
import { LineChart, Legend, Ring } from "../charts";
import { ago, num, stamp, words } from "../format";
import { demo } from "../api";
import { useHistory } from "./useHistory";
import RoomEvidence from "./RoomEvidence";
import { DataStates } from "./DataStates";

const NODE = { node_breathe_1: ["ESP32 Node A", "Air and comfort"], node_breathe_2: ["ESP32 Node B", "Activity, sound and power"] };
const STATUS_TONE = { reporting: "ok", warming: "warn", stale: "warn", missing: "muted" };
const STATUS_TEXT = { reporting: "Reporting", warming: "Warming up", stale: "Stale", missing: "No readings" };
const HAZARD = {
  WAITING: "Awaiting readings", PARTIAL: "Incomplete readings", STALE: "Readings expired", CALIBRATING: "Sensors warming up",
  OPTIMAL: "Within prototype thresholds", DEGRADED_AIR: "Review room air", CRITICAL_FIRE: "Flame warning", CRITICAL_GAS: "Air warning",
};
const hazardTone = (h) => (h?.startsWith("CRITICAL") ? "bad" : h === "OPTIMAL" ? "ok" : h === "DEGRADED_AIR" ? "warn" : "muted");
const scoreColor = (s, h) => (h?.startsWith("CRITICAL") ? "#f87171" : s == null ? "#5b6a7e" : s < 35 ? "#f87171" : s < 70 ? "#fbbf24" : "#2dd4bf");

const LABELS = {
  mq135: ["MQ135 air · raw", " counts"], temp_c: ["Temperature", " °C"], rh_pct: ["Humidity", " %"], flame: ["Flame input", ""],
  ldr_pct: ["Daylight · LDR", " %"], servo_actual: ["Shade feedback", "°"], sound_rms: ["Sound · relative RMS", " counts"],
  fan_actual: ["Fan feedback", ""], motion: ["PIR motion", ""], obstacle: ["IR obstacle", ""], distance_cm: ["Ultrasonic distance", " cm"],
  water_detected: ["Water probe", ""], water_raw: ["Water · raw", " counts"], soil_pct: ["Planter moisture", " %"], soil_raw: ["Soil · raw", " counts"],
  mq7_raw: ["MQ7 · experimental raw", " counts"], mq3: ["MQ3 · simulator fixture (not fitted)", " counts"], sos: ["Physical SOS input", ""],
};
const show = (k, v) => (typeof v === "boolean" ? (v ? (k === "flame" ? "Triggered" : "Yes") : k === "flame" ? "Clear" : "No") : num(v, Number.isInteger(v) ? 0 : 1, LABELS[k]?.[1] || ""));

export default function BreatheNet({ ov, st, act, busy }) {
  const history = useHistory(ov.ledger.count);
  const room = ov.room;
  const a = st.nodes.node_breathe_1?.values || {};
  const b = st.nodes.node_breathe_2?.values || {};
  const pts = history?.points || [];
  const cmd = room.cmd;
  const color = scoreColor(st.score, st.hazard);
  const sourceKind = demo ? "demo" : "hardware";

  return (
    <>
      <DataStates />
      <div className="cx-grid wide">
        <Card title="Room A · air and safety" icon={Wind} action={<><Source kind={sourceKind} /><Badge tone={hazardTone(st.hazard)}>{HAZARD[st.hazard] || words(st.hazard)}</Badge></>}>
          <div className="cx-hero">
            <Ring value={st.score} label="room index" color={color} />
            <div className="cx-hero-text">
              <h3>{HAZARD[st.hazard] || words(st.hazard)}</h3>
              <p className="cx-help">
                A relative index from 100, using prototype thresholds on the available inputs. A flame warning caps it at 10. Raw sensor counts cannot establish exposure, occupancy or patient condition.
              </p>
              {st.penalties && (
                <div className="cx-penalties">
                  {Object.entries(st.penalties).map(([k, v]) => (
                    <div key={k}>
                      <small>{words(k)}</small>
                      <div className="bar">
                        <i style={{ width: Math.min(100, v * 10) + "%" }} />
                      </div>
                      <b className="tnum">−{num(v, 1)}</b>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </Card>
        <Card title="Sensor nodes" icon={Cpu} sub="signed packets">
          {Object.entries(NODE).map(([id, [name, role]]) => {
            const n = st.nodes[id] || { status: "missing" };
            const dev = ov.devices.find((d) => d.node === id) || {};
            return (
              <div key={id} className="cx-node">
                <span className={"cx-dot " + (n.status === "reporting" ? "ok live" : n.status === "missing" ? "" : "warn")} />
                <div className="grow">
                  <b>{name}</b>
                  <small>{role}</small>
                </div>
                <div className="r">
                  <Badge tone={STATUS_TONE[n.status]}>{STATUS_TEXT[n.status] || words(n.status)}</Badge>
                  <small>
                    {n.ts ? ago(n.ts * 1000) : "no sample"} · seq {dev.last_seq ?? "—"}
                    {dev.sig_failures ? " · " + dev.sig_failures + " bad signatures" : ""}
                  </small>
                </div>
              </div>
            );
          })}
          <p className="cx-faint" style={{ marginTop: 10 }}>
            Freshness comes from the gateway receipt time. A dash means a channel is unavailable.
          </p>
        </Card>
      </div>

      <div className="cx-grid k4">
        <Stat icon={Thermometer} tone="amber" label="Temperature" value={num(a.temp_c, 1)} unit="°C" note="DHT11 · Node A" />
        <Stat icon={Droplets} tone="blue" label="Humidity" value={num(a.rh_pct, 0)} unit="%" note="DHT11 · Node A" />
        <Stat icon={Wind} tone="teal" label="Air sensor" value={num(a.mq135, 0)} unit="counts" note="MQ135 raw response · Node A" />
        <Stat icon={Flame} tone={a.flame ? "red" : "teal"} label="Flame input" value={a.flame == null ? "—" : a.flame ? "Triggered" : "Clear"} note="Digital flame sensor · Node A" />
      </div>

      <div className="cx-grid k2">
        <Card title="Room index" icon={Gauge} sub={pts.length ? pts.length + " recorded samples" : ""}>
          {pts.length > 1 ? (
            <>
              <LineChart points={pts} series={[{ key: "score", label: "Room index", color: "#2dd4bf", unit: "", digits: 1 }]} domain={[0, 100]} band={[70, 100]} />
              <Legend series={[{ key: "s", label: "Room index (0–100)", color: "#2dd4bf" }]} />
            </>
          ) : (
            <Empty icon={History} title="No recorded samples yet">Trends appear after the gateway stores readings.</Empty>
          )}
        </Card>
        <Card title="Temperature and humidity" icon={Thermometer}>
          {pts.length > 1 ? (
            <>
              <LineChart points={pts} series={[{ key: "temp_c", label: "Temperature", color: "#fbbf24", unit: " °C" }, { key: "rh_pct", label: "Humidity", color: "#60a5fa", unit: " %", digits: 0 }]} />
              <Legend series={[{ key: "t", label: "Temperature", unit: " °C", color: "#fbbf24" }, { key: "h", label: "Humidity", unit: " %", color: "#60a5fa" }]} />
            </>
          ) : (
            <Empty icon={History} title="No recorded samples yet" />
          )}
        </Card>
        <Card title="Gas sensors" icon={Wind} sub="raw ADC counts">
          {pts.length > 1 ? (
            <>
              <LineChart points={pts} series={[{ key: "mq135", label: "MQ135", color: "#2dd4bf", unit: "", digits: 0 }, { key: "mq7_raw", label: "MQ7", color: "#a78bfa", unit: "", digits: 0 }]} />
              <Legend series={[{ key: "a", label: "MQ135 air", color: "#2dd4bf" }, { key: "b", label: "MQ7 raw (Node B)", color: "#a78bfa" }]} />
            </>
          ) : (
            <Empty icon={History} title="No recorded samples yet" />
          )}
        </Card>
        <Card title="Sound level" icon={Volume2} sub="relative RMS counts">
          {pts.some((p) => p.sound_rms != null) ? (
            <>
              <LineChart points={pts} series={[{ key: "sound_rms", label: "Sound RMS", color: "#fb7185", unit: "", digits: 0 }]} />
              <Legend series={[{ key: "s", label: "Relative sound (not dB)", color: "#fb7185" }]} />
            </>
          ) : (
            <Empty icon={Volume2} title="No sound samples" />
          )}
        </Card>
      </div>

      <div className="cx-grid k3">
        <Card title="Room controls" icon={Fan} action={<Badge tone={cmd.hold ? "warn" : "info"}>{cmd.hold ? "Held" : cmd.auto_mode ? "Automatic" : "Manual"}</Badge>}>
          <p className="cx-help">Buttons send requested states. Reported feedback below shows what the devices confirmed.{cmd.hold ? " Physical outputs are held on this gateway." : ""}</p>
          <div className="cx-split" style={{ marginTop: 10 }}>
            <button disabled={busy || cmd.hold} onClick={() => act("breathenet/control", { fan_relay: cmd.fan_relay ? 0 : 1 }, "Fan " + (cmd.fan_relay ? "off" : "on") + " requested")}>
              <Fan />
              Fan {cmd.fan_relay ? "on" : "off"}
            </button>
            <button disabled={busy || cmd.hold} onClick={() => act("breathenet/control", { servo_angle: cmd.servo_angle ? 0 : 90 }, "Shade change requested")}>
              <Blinds />
              Shade {cmd.servo_angle}°
            </button>
            <button disabled={busy || cmd.hold || cmd.auto_mode} onClick={() => act("breathenet/control", { auto_mode: true }, "Automatic control resumed")}>
              <RotateCcw />
              Automatic
            </button>
            <button disabled={busy} onClick={() => act("breathenet/calibrate", {}, "Baseline saved for the next sample")}>
              <CircleDot />
              Calibrate
            </button>
          </div>
          <div className="cx-rows" style={{ marginTop: 10 }}>
            <Row label="Fan feedback" icon={Fan}>{b.fan_actual == null ? "—" : b.fan_actual ? "Running" : "Off"}</Row>
            <Row label="Shade feedback" icon={Sun}>{num(a.servo_actual, 0, "°")}</Row>
          </div>
        </Card>
        <Card title="Alerts" icon={Flame}>
          {st.flags?.length ? (
            <div className="cx-rows">
              {st.flags.map((f) => (
                <Row key={f} label={words(f)} icon={Flame}>
                  <Badge tone="bad">Active</Badge>
                </Row>
              ))}
            </div>
          ) : st.hazard?.startsWith("CRITICAL") || st.hazard === "DEGRADED_AIR" ? (
            <p className="cx-help">{HAZARD[st.hazard]}. Check the room.</p>
          ) : (
            <Empty icon={BadgeCheck} title="No active alerts">Room readings are within the prototype thresholds or unavailable.</Empty>
          )}
          {(b.water_detected || b.obstacle) && <p className="cx-help">Maintenance: {[b.water_detected && "water detected", b.obstacle && "obstacle signal"].filter(Boolean).join(", ")}.</p>}
        </Card>
        <Card title="Staff badge" icon={BadgeCheck}>
          <p className="cx-help">{room.badge ? words(room.badge.action) + " · " + (room.badge.blood_group || room.badge.full_name || "") : "No badge scanned."}</p>
          {demo ? (
            <div className="cx-split" style={{ marginTop: 10 }}>
              <button disabled={busy} onClick={() => act("breathenet/rfid-scan", { uid: "A001" }, "Resident badge scanned (O+)")}>Tap resident · O+</button>
              <button disabled={busy || !room.incident} onClick={() => act("breathenet/rfid-scan", { uid: "B002", reset: !!room.incident?.ack_at }, "Warden badge scanned")}>
                {room.incident?.ack_at ? "Reset alarm" : "Acknowledge as warden"}
              </button>
            </div>
          ) : (
            <p className="cx-faint" style={{ marginTop: 8 }}>Badge scans need a provisioned reader.</p>
          )}
        </Card>
      </div>

      <RoomEvidence revision={ov.ledger.count} />

      <Card title="Sensor inventory" icon={Zap} sub="every channel, latest sample">
        <div className="cx-inventory">
          {Object.entries(NODE).map(([id, [name]]) => {
            const n = st.nodes[id] || {};
            const vals = Object.entries(n.values || {});
            return (
              <div key={id}>
                <h4>
                  {name} <span className="cx-faint">· {stamp(n.ts)}</span>
                </h4>
                {vals.length ? (
                  <div className="cx-rows">
                    {vals.map(([k, v]) => (
                      <Row key={k} label={LABELS[k]?.[0] || words(k)}>{show(k, v)}</Row>
                    ))}
                  </div>
                ) : (
                  <p className="cx-faint">No readings from this node.</p>
                )}
              </div>
            );
          })}
        </div>
        <p className="cx-faint" style={{ marginTop: 10 }}>Gas values are raw ADC trends, not ppm. The MQ7 needs heater-cycle validation. No MQ3 is fitted; it appears only as a labelled simulator fixture.</p>
      </Card>
    </>
  );
}
