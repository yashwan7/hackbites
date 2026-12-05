import { useEffect, useRef, useState } from "react";
import { Badge } from "../ui";

export const BAND = {
  RED: { tone: "bad", text: "Immediate", color: "#f87171" },
  YELLOW: { tone: "warn", text: "Delayed", color: "#fbbf24" },
  GREEN: { tone: "ok", text: "Minimal", color: "#34d399" },
  UNASSESSED: { tone: "info", text: "Needs assessment", color: "#38bdf8" },
};

export function BandBadge({ band }) {
  const b = BAND[band] || BAND.UNASSESSED;
  return <Badge tone={b.tone}>{b.text}</Badge>;
}

/** Seconds on the gateway clock (simulation time in drills), ticking locally between polls. */
export function useClock(serverNow) {
  const [t, setT] = useState(Date.now());
  const base = useRef({ s: serverNow, l: Date.now() });
  useEffect(() => {
    const i = setInterval(() => setT(Date.now()), 1000);
    return () => clearInterval(i);
  }, []);
  if (base.current.s !== serverNow) base.current = { s: serverNow, l: Date.now() };
  return serverNow + Math.max(0, t - base.current.l) / 1000;
}

export const mmss = (s) => {
  const neg = s < 0;
  s = Math.abs(Math.round(s));
  return (neg ? "+" : "") + Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0");
};

export function GoldenBar({ remaining, total = 3600 }) {
  const frac = Math.max(0, Math.min(1, remaining / total));
  const over = remaining < 0;
  const color = over ? "#f87171" : frac < 0.25 ? "#fbbf24" : "#2563eb";
  return (
    <div className="cx-golden" title={over ? "Golden hour elapsed" : "Golden hour remaining"}>
      <div className="bar">
        <i style={{ width: (over ? 100 : frac * 100) + "%", background: color }} />
      </div>
      <b className="tnum" style={{ color }}>{over ? "over " + mmss(-remaining) : mmss(remaining)}</b>
    </div>
  );
}

export const VITALS = [
  ["heart_rate", "Heart rate", "bpm", 20, 250],
  ["spo2", "SpO₂", "%", 50, 100],
  ["systolic_bp", "Systolic BP", "mmHg", 40, 260],
  ["respiratory_rate", "Resp. rate", "/min", 2, 70],
  ["temperature", "Temperature", "°C", 30, 44],
];

/** Highlight measured abnormal vital values only; never infer missing values. */
export function vitalTone(key, val) {
  if (val == null || !Number.isFinite(val)) return "";
  switch (key) {
    case "heart_rate":
      return val > 135 || val < 45 ? "bad" : val > 110 || val < 55 ? "warn" : "";
    case "spo2":
      return val < 85 ? "bad" : val < 95 ? "warn" : "";
    case "systolic_bp":
      return val < 80 || val > 190 ? "bad" : val < 95 || val > 160 ? "warn" : "";
    case "respiratory_rate":
      return val > 32 || val < 8 ? "bad" : val > 24 || val < 10 ? "warn" : "";
    case "temperature":
      return val >= 39.5 || val <= 35.0 ? "bad" : val >= 38.0 || val < 36.0 ? "warn" : "";
    default:
      return "";
  }
}

/** Shock Index (HR / SBP) computed strictly when both vitals are measured. */
export function shockIndex(vitals) {
  const hr = vitals?.heart_rate;
  const sbp = vitals?.systolic_bp;
  if (hr == null || sbp == null || sbp <= 0) return null;
  return hr / sbp;
}

export function formatSbar(c, remainingS, hospitalName) {
  const si = shockIndex(c.vitals);
  const vitalsStr = VITALS
    .map(([k, label, unit]) => `${label}: ${c.vitals?.[k] == null ? "Not measured" : `${c.vitals[k]} ${unit}`}`)
    .join(" | ");
  const flags = c.red_flags?.length ? c.red_flags.map((f) => f.replace(/_/g, " ")).join(", ") : "None recorded";
  const reasons = c.triage?.reasons?.length
    ? c.triage.reasons.map((r) => `${r.text} (+${r.points})`).join("; ")
    : "No measured rule elevations";
  const gh = remainingS == null ? "—" : remainingS < 0 ? `Elapsed (+${mmss(-remainingS)})` : `${mmss(remainingS)} remaining`;
  return [
    `[REsq-mesh SBAR Handoff Brief — Decision Support Only]`,
    `S (Situation): ${c.label} (${c.id || c.incident_id || "SOS"}) · Triage: ${c.triage?.band || "UNASSESSED"} (Priority ${c.triage?.priority ?? "—"})`,
    `B (Background): Source=${c.source} · Blood Group=${c.blood_group || "Unknown (O- contingency)"} · Red Flags=${flags}`,
    `A (Assessment): ${vitalsStr}${si != null ? ` | Shock Index=${si.toFixed(2)}` : ""}`,
    `   Reasons: ${reasons}`,
    `R (Recommendation): Golden Hour=${gh}${hospitalName ? ` · Destination=${hospitalName}` : ""}`,
  ].join("\n");
}
