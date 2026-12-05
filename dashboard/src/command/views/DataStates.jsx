import { Badge } from "../ui";

/** One legend for every view: how live, stale, simulated, unverified and missing data look. */
export function DataStates() {
  return (
    <div className="cx-states" aria-label="Data state legend">
      <Badge tone="ok">Live device</Badge>
      <Badge tone="warn">Stale</Badge>
      <Badge tone="demo">Simulated</Badge>
      <Badge tone="info">Unverified</Badge>
      <Badge tone="muted">Missing · —</Badge>
      <Badge tone="muted">Model unavailable</Badge>
    </div>
  );
}

export const NODE_TONE = { REPORTING: "ok", STALE: "warn", NO_DATA: "muted" };
export const NODE_TEXT = { REPORTING: "Reporting", STALE: "Stale", NO_DATA: "No data" };
