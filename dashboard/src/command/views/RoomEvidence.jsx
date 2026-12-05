import { BadgeCheck, Fan, MapPin, Zap } from "lucide-react";
import { Badge, Card, Row } from "../ui";
import { num, stamp, words } from "../format";
import { usePoll } from "./usePoll";

const FEEDBACK = {
  CURRENT_DETECTED: ["ok", "Current detected"],
  NO_CURRENT: ["warn", "No current"],
  MEASURED_UNCLASSIFIED: ["info", "Measured · threshold not set"],
  UNAVAILABLE: ["muted", "No valid current reading"],
};

/** Relay command versus measured ACS712 current, GPS validity and badge events. */
export default function RoomEvidence({ revision }) {
  const { data } = usePoll("evidence", 5000, revision);
  if (!data) return null;
  const f = data.fan;
  const [tone, text] = FEEDBACK[f.feedback] || ["muted", f.feedback];
  const g = data.gps;
  return (
    <div className="cx-grid k3">
      <Card title="Exhaust fan evidence" icon={Fan} action={<Badge tone={tone}>{text}</Badge>}>
        <div className="cx-rows">
          <Row label="Relay command">{f.relay_command == null ? "—" : f.relay_command ? "ON" : "OFF"}{f.command_held ? " · held" : ""}</Row>
          <Row label="Relay state reported">{f.relay_state_reported == null ? "—" : f.relay_state_reported ? "ON" : "OFF"}</Row>
          <Row label="ACS712 current" icon={Zap}>{f.current_a == null ? "—" : num(f.current_a, 3) + " A"}</Row>
          <Row label="Feedback threshold">{f.threshold_a == null ? "Not configured" : num(f.threshold_a, 2) + " A"}</Row>
        </div>
        <p className="cx-faint" style={{ marginTop: 8 }}>
          A command never counts as a running fan. Only a fresh, validated current reading does. Set TRIARCH_FAN_MIN_CURRENT_A after measuring the real fan.
        </p>
      </Card>
      <Card title="GPS fix" icon={MapPin} action={<Badge tone={g.valid ? "ok" : "muted"}>{g.valid ? "Valid fix" : "No valid fix"}</Badge>}>
        <div className="cx-rows">
          <Row label="NEO-6 status">{g.fix ? words(g.fix) : "Not reported"}</Row>
          <Row label="Position">{g.valid ? num(g.lat, 5) + ", " + num(g.lng, 5) : "—"}</Row>
          <Row label="Sample">{stamp(g.ts)}</Row>
        </div>
        {g.fallback && <p className="cx-faint" style={{ marginTop: 8 }}>{g.fallback} is used for the map and SOS.</p>}
      </Card>
      <Card title="RFID badge events" icon={BadgeCheck} sub="RC522 · Node A">
        {data.rfid.events.length ? (
          <div className="cx-rows">
            {data.rfid.events.slice(0, 5).map((e, i) => (
              <Row key={i} label={words(e.action) + " · " + words(e.role)}>{stamp(e.ts)}</Row>
            ))}
          </div>
        ) : (
          <p className="cx-help">No badge taps recorded. A tap is a local badge event, not a patient identity.</p>
        )}
      </Card>
    </div>
  );
}
