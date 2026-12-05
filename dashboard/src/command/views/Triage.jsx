import { useState } from "react";
import { ArrowRight, Droplet, Info, ListOrdered, Stethoscope, Timer } from "lucide-react";
import { Badge, Card, Empty, Loading } from "../ui";
import { num } from "../format";
import { useCare } from "./Patients";
import { BAND, BandBadge, GoldenBar, shockIndex, useClock } from "./careUi";

export default function Triage({ ov, go }) {
  const { data } = useCare(ov);
  const now = useClock(data?.now ?? 0);
  const [band, setBand] = useState("ALL");
  if (!data) return <Loading lines={6} />;
  const allItems = data.items.filter((c) => c.status !== "handed_off");
  const items = allItems.filter((c) => band === "ALL" || c.triage.band === band);
  const bands = ["RED", "UNASSESSED", "YELLOW", "GREEN"];
  const erEtaS = (data.nearest_emergency?.eta_min_est ?? 0) * 60;

  return (
    <>
      <div className="cx-bandstrip">
        {bands.map((b) => (
          <div key={b} style={{ "--c": BAND[b].color, cursor: "pointer" }} onClick={() => setBand(band === b ? "ALL" : b)}>
            <b className="tnum">{allItems.filter((c) => c.triage.band === b).length}</b>
            <span>{BAND[b].text}</span>
          </div>
        ))}
        <div className="note">
          <Info />
          <span>
            <b>{data.rule}.</b> Uses nearest emergency ER
            {data.nearest_emergency ? " (" + data.nearest_emergency.name.split(",")[0] + ", ~" + data.nearest_emergency.eta_min_est + " min straight-line)" : ""}.
          </span>
        </div>
      </div>

      <Card
        title="Harm-ranked queue"
        icon={ListOrdered}
        sub="highest harm first · click any band card above or filter below"
        action={
          <div className="cx-chips-wrap">
            {["ALL", ...bands].map((b) => (
              <button key={b} className={"cx-chipbtn" + (band === b ? " on" : "")} onClick={() => setBand(b)}>
                {b === "ALL" ? "All (" + allItems.length + ")" : BAND[b].text}
              </button>
            ))}
          </div>
        }
        flush
      >
        {items.length ? (
          <ol className="cx-queue">
            {items.map((c, i) => {
              const remaining = c.onset_at + 3600 - now;
              const tightWindow = erEtaS > 0 && remaining - erEtaS <= 600;
              const si = shockIndex(c.vitals);
              const totalReasonPts = (c.triage.reasons || []).reduce((s, r) => s + r.points, 0);
              return (
                <li key={c.id || c.incident_id} style={{ "--c": BAND[c.triage.band].color }}>
                  <span className="rank tnum">{i + 1}</span>
                  <div className="main">
                    <div className="cx-split">
                      <b>{c.label}</b>
                      <BandBadge band={c.triage.band} />
                      {c.source === "drill" && <Badge tone="demo">Drill</Badge>}
                      {c.virtual && <Badge tone="bad">Open SOS</Badge>}
                      {c.blood_group && <Badge tone="bad">{c.blood_group}</Badge>}
                      {si != null && si >= 1.0 && <Badge tone="warn">SI {si.toFixed(2)}</Badge>}
                      {tightWindow && <Badge tone="warn" icon={Timer}>{remaining < 0 ? "Past golden hour" : "Tight ER window"}</Badge>}
                    </div>

                    {totalReasonPts > 0 && (
                      <div className="cx-pts" title="Proportional rule point breakdown">
                        {c.triage.reasons.map((r) => (
                          <i
                            key={r.text}
                            style={{
                              width: (r.points / Math.max(totalReasonPts, 1)) * 100 + "%",
                              background: r.points >= 2.5 ? "#f87171" : r.points >= 1.5 ? "#fbbf24" : "#38bdf8",
                            }}
                            title={r.text + " (+" + r.points + ")"}
                          />
                        ))}
                      </div>
                    )}

                    <div className="reasons">
                      {c.triage.reasons.length ? (
                        c.triage.reasons.map((r) => (
                          <span key={r.text} className="cx-tag">{r.text} <em>+{r.points}</em></span>
                        ))
                      ) : (
                        <span className="cx-faint">{c.triage.band === "UNASSESSED" ? "No measured values yet. Assess and record vitals." : "Measured values within the rule's ranges."}</span>
                      )}
                    </div>
                  </div>
                  <div className="score">
                    <small>Priority</small>
                    <b className="tnum">{c.triage.priority == null ? "—" : num(c.triage.priority, 1)}</b>
                    <small>severity {c.triage.severity == null ? "—" : num(c.triage.severity, 1)}</small>
                  </div>
                  <div className="gh">
                    <small>Golden hour</small>
                    <GoldenBar remaining={remaining} />
                  </div>
                  <div className="acts">
                    <button className="btn-sm" onClick={() => go("patients", { id: c.id || c.incident_id })}>
                      <Stethoscope />
                      Assess
                    </button>
                    <button className="btn-sm" disabled={!c.id} onClick={() => go("golden", { id: c.id })}>
                      Hand off
                      <ArrowRight />
                    </button>
                    {c.blood_group && (
                      <button className="btn-sm" onClick={() => go("blood", { group: c.blood_group })}>
                        <Droplet />
                        {c.blood_group}
                      </button>
                    )}
                  </div>
                </li>
              );
            })}
          </ol>
        ) : (
          <Empty icon={ListOrdered} title={allItems.length ? "No casualties in this triage band" : "Queue is empty"}>
            {allItems.length ? "Select All above to view the full queue." : "Casualties appear here when registered or when an SOS opens."}
          </Empty>
        )}
      </Card>
    </>
  );
}
