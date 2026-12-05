import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { AlertTriangle, CheckCircle2, CircleAlert, X } from "lucide-react";

export function Logo() {
  return (
    <svg viewBox="0 0 42 40" fill="none" aria-hidden="true">
      <path d="M21 3 39 35H29L16 12Z" fill="#60a5fa" />
      <path d="M14 16 3 35H13L19 25Z" fill="#0e9f94" />
      <path d="M20.8 28 17 35H25Z" fill="#a7f3e8" />
    </svg>
  );
}

export function Card({ title, icon: I, sub, action, children, flush, className = "", ...rest }) {
  return (
    <section className={"cx-card " + className} {...rest}>
      {(title || action) && (
        <div className="cx-card-head">
          {title && (
            <h2>
              {I && <I />}
              {title}
            </h2>
          )}
          {sub && <span className="sub">{sub}</span>}
          {action && <div className="act">{action}</div>}
        </div>
      )}
      <div className={"cx-card-body" + (flush ? " flush" : "")}>{children}</div>
    </section>
  );
}

export function Stat({ icon: I, label, value, unit, note, tone = "teal", children }) {
  return (
    <div className={"cx-card cx-stat tone-" + tone}>
      <span className="label">
        {I && <I />}
        {label}
      </span>
      <span className="value">
        {value}
        {unit && <small>{unit}</small>}
      </span>
      {note && <span className="note">{note}</span>}
      {children}
    </div>
  );
}

export function Badge({ tone = "", icon: I, children, title }) {
  return (
    <span className={"cx-badge " + tone} title={title}>
      {I && <I />}
      {children}
    </span>
  );
}

/** Where a value came from. Never hide this next to availability numbers. */
export function Source({ kind }) {
  const map = {
    demo: ["demo", "Simulation"],
    demo_fleet: ["demo", "Simulated fleet"],
    directory: ["muted", "Demo directory"],
    reported: ["info", "Reported"],
    hardware: ["ok", "Device"],
    measured: ["ok", "Measured"],
    estimated: ["warn", "Estimated"],
    none: ["muted", "Not reported"],
  };
  const [tone, text] = map[kind] || ["muted", kind];
  return <Badge tone={tone}>{text}</Badge>;
}

export function Row({ label, icon: I, children }) {
  return (
    <div className="cx-row">
      <span>
        {I && <I />}
        {label}
      </span>
      <b>{children}</b>
    </div>
  );
}

export function Empty({ icon: I = CircleAlert, title, children, action }) {
  return (
    <div className="cx-empty">
      <span className="ico">
        <I />
      </span>
      <strong>{title}</strong>
      {children && <p>{children}</p>}
      {action}
    </div>
  );
}

export function Skeleton({ h = 16, w = "100%", style }) {
  return <div className="cx-skel" style={{ height: h, width: w, ...style }} aria-hidden="true" />;
}

export function Loading({ lines = 4 }) {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 10 }} aria-busy="true" aria-label="Loading">
      {Array.from({ length: lines }, (_, i) => (
        <Skeleton key={i} h={14} w={90 - i * 12 + "%"} />
      ))}
    </div>
  );
}

export function Seg({ value, onChange, options, label }) {
  return (
    <div className="cx-seg" role="group" aria-label={label}>
      {options.map(([v, text, n]) => (
        <button key={v} type="button" aria-pressed={value === v} onClick={() => onChange(v)}>
          {text}
          {n != null && <span className="n">{n}</span>}
        </button>
      ))}
    </div>
  );
}

export function Dialog({ title, onClose, children }) {
  const ref = useRef(null);
  useEffect(() => {
    const el = ref.current;
    const previous = document.activeElement;
    el.showModal();
    return () => {
      el.close();
      previous?.focus?.();
    };
  }, []);
  return (
    <dialog
      ref={ref}
      className="cx-dialog"
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => e.target === ref.current && onClose()}
    >
      <div className="in">
        <div className="cx-split">
          <h2 className="grow">{title}</h2>
          <button className="btn-ghost btn-icon btn-sm" aria-label="Close" onClick={onClose}>
            <X />
          </button>
        </div>
        {children}
      </div>
    </dialog>
  );
}

const ToastContext = createContext(() => {});
export const useToast = () => useContext(ToastContext);

export function ToastProvider({ children }) {
  const [items, setItems] = useState([]);
  const push = useCallback((text, tone = "ok") => {
    const id = Math.random().toString(36).slice(2);
    setItems((x) => [...x.slice(-3), { id, text, tone }]);
    setTimeout(() => setItems((x) => x.filter((t) => t.id !== id)), tone === "bad" ? 7000 : 4200);
  }, []);
  return (
    <ToastContext.Provider value={push}>
      {children}
      <div className="cx-toasts" role="status" aria-live="polite">
        {items.map((t) => (
          <div key={t.id} className={"cx-toast " + t.tone}>
            {t.tone === "bad" ? <AlertTriangle /> : <CheckCircle2 />}
            <span>{t.text}</span>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}
