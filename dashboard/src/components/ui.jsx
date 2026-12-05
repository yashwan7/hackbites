export const fmt = (v, n = 2) =>
  v == null
    ? "—"
    : Number(v).toLocaleString("en-IN", {
        minimumFractionDigits: n,
        maximumFractionDigits: n,
      });
export const words = (s) =>
  String(s || "")
    .replaceAll("_", " ")
    .toLowerCase()
    .replace(/^./, (c) => c.toUpperCase());
export const when = (t) =>
  new Date(t * 1000).toLocaleTimeString("en-IN", { hour12: false });
export function Panel({ title, action, children }) {
  return (
    <section className="panel">
      <div className="panelHead">
        <h2>{title}</h2>
        {action}
      </div>
      <div className="body">{children}</div>
    </section>
  );
}
export function Metric({
  icon: I,
  label,
  value,
  suffix,
  note,
  color = "green",
}) {
  return (
    <section className="metric panel">
      <span className={"metricIcon " + color}>
        <I />
      </span>
      <div>{label}</div>
      <strong>
        {value}
        <small>{suffix}</small>
      </strong>
      <small>{note}</small>
    </section>
  );
}
export function Row({ label, value }) {
  return (
    <div className="row">
      <span>{label}</span>
      <b>{value}</b>
    </div>
  );
}
export function Pill({ tone = "green", children }) {
  return <span className={"pill " + tone}>{children}</span>;
}
