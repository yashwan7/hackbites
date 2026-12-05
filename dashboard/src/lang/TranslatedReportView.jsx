import { useEffect, useState } from "react";
import { Languages, Printer, ShieldAlert } from "lucide-react";
import { fetchTranslatedReport, LANG_OPTIONS, langLabel } from "./langApi";
import "./lang.css";

export default function TranslatedReportView({ incidentId, revision }) {
  const [lang, setLang] = useState("en-IN");
  const [showOriginal, setShowOriginal] = useState(false);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!incidentId || lang === "en-IN") {
      setData(null);
      setError("");
      return;
    }
    let alive = true;
    setLoading(true);
    setError("");
    fetchTranslatedReport(incidentId, lang)
      .then((res) => {
        if (alive) setData(res);
      })
      .catch((err) => {
        if (alive) {
          setData(null);
          setError(err.message || "Translation unavailable");
        }
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [incidentId, lang, revision]);

  const orig = data?.original;
  const tr = data?.translated;

  return (
    <div className="tri-lang">
      <div className="tri-lang-meta tri-lang-noprint">
        <label htmlFor={"rep-lang-" + incidentId}>
          <Languages size={14} style={{ verticalAlign: "text-bottom", marginRight: 5 }} />
          Report language
        </label>
        <div className="tri-lang-row">
          <select
            id={"rep-lang-" + incidentId}
            aria-label="Report language"
            value={lang}
            onChange={(e) => setLang(e.target.value)}
          >
            {LANG_OPTIONS.map((opt) => (
              <option key={opt.code} value={opt.code}>
                {opt.name} · {opt.native}
              </option>
            ))}
          </select>
          <button type="button" onClick={() => window.print()}>
            <Printer size={14} /> Print report
          </button>
        </div>
      </div>

      {lang !== "en-IN" && (
        <div className="tri-lang-box tri-lang-printable">
          {loading ? (
            <small className="tri-lang-sub">Translating report into {langLabel(lang)}…</small>
          ) : error || (data && !data.translation_available) ? (
            <div role="alert" className="tri-lang-warn">
              <ShieldAlert size={14} style={{ verticalAlign: "text-bottom", marginRight: 6 }} />
              {data?.disclaimer || error || "Translation unavailable"} — original signed English record remains intact above.
            </div>
          ) : (
            data &&
            tr &&
            orig && (
              <>
                <div className="tri-lang-meta">
                  <span className="tri-lang-pill warn">
                    {data.disclaimer || "Machine translation, verify with staff"}
                  </span>
                  <span className={"tri-lang-pill " + (data.numbers_preserved ? "ok" : "warn")}>
                    {data.numbers_preserved
                      ? "Numbers preserved"
                      : `Check numbers: ${(data.missing_numbers || []).join(", ")}`}
                  </span>
                </div>

                <div className="tri-lang-indic">
                  <div>
                    <strong>{orig.incident.id}</strong> · {tr.category_label}
                  </div>
                  <div>
                    <small className="tri-lang-sub">Status:</small> {tr.status_label}
                  </div>
                </div>

                <ol style={{ margin: "4px 0 0 18px", padding: 0 }} className="tri-lang-indic">
                  {orig.timeline.map((ev, idx) => (
                    <li key={ev.kind + ev.timestamp} style={{ marginBottom: 4 }}>
                      <span>{tr.timeline_labels?.[idx] || ev.label}</span>{" "}
                      <small className="tri-lang-sub">({ev.timestamp})</small>
                    </li>
                  ))}
                </ol>

                <div className="tri-lang-meta">
                  <span>
                    Signature: {orig.integrity.capsule_signature_valid ? "Verified" : "Check failed"} · Ledger:{" "}
                    {orig.integrity.ledger_status}
                  </span>
                  <button
                    type="button"
                    className="tri-lang-noprint"
                    style={{ minHeight: 32, padding: "2px 8px", fontSize: 12 }}
                    onClick={() => setShowOriginal((v) => !v)}
                  >
                    {showOriginal ? "Hide original" : "Show original"}
                  </button>
                </div>

                {showOriginal && (
                  <div className="tri-lang-msg" style={{ fontSize: 12 }}>
                    <strong>Original English Record ({orig.incident.id})</strong>
                    <span>Category: {orig.incident.category} · Status: {orig.incident.status}</span>
                    {orig.timeline.map((ev) => (
                      <span key={ev.kind + ev.timestamp}>
                        {ev.label} — {ev.timestamp}
                      </span>
                    ))}
                  </div>
                )}
              </>
            )
          )}
        </div>
      )}
    </div>
  );
}
