export const num = (v, digits = 0, unit = "") =>
  v == null || !Number.isFinite(+v)
    ? "—"
    : (+v).toLocaleString("en-IN", { minimumFractionDigits: digits, maximumFractionDigits: digits }) + unit;

export const words = (s) =>
  String(s || "")
    .replaceAll("_", " ")
    .toLowerCase()
    .replace(/^./, (c) => c.toUpperCase());

const toDate = (t) => (t == null ? null : new Date(typeof t === "number" ? t * 1000 : t));

export const clock = (t) =>
  t == null ? "—" : toDate(t).toLocaleTimeString("en-IN", { hour12: false });

export const stamp = (t) =>
  t == null
    ? "—"
    : toDate(t).toLocaleString("en-IN", {
        day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false,
      });

export function ago(t, now = Date.now()) {
  if (t == null) return "never";
  const s = Math.max(0, Math.round((now - toDate(t).getTime()) / 1000));
  if (s < 5) return "just now";
  if (s < 60) return s + " s ago";
  if (s < 3600) return Math.floor(s / 60) + " min ago";
  if (s < 86400) return Math.floor(s / 3600) + " h ago";
  return Math.floor(s / 86400) + " d ago";
}

export const duration = (n) =>
  n == null || !Number.isFinite(n)
    ? "—"
    : Math.floor(Math.max(0, n) / 60) + "m " + String(Math.floor(Math.max(0, n)) % 60).padStart(2, "0") + "s";

export const km = (d) => (d == null ? "—" : d < 1 ? Math.round(d * 1000) + " m" : d.toFixed(d < 10 ? 1 : 0) + " km");

export const shortHash = (h) => (h ? h.slice(0, 10) + "…" + h.slice(-6) : "—");

export const reasons = {
  ACTIVE_FLAME: "Flame alert",
  SMOKE_GAS_EXPOSURE: "Air warning",
  MANUAL_SOS: "Manual SOS",
  PANIC_BUTTON: "SOS button",
  fire: "Flame alert",
  smoke: "Air warning",
  panic: "SOS button",
  manual: "Manual SOS",
  unknown: "Room alert",
};
export const reason = (k) => reasons[k] || words(k);
