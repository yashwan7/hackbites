import { useEffect, useMemo, useRef, useState } from "react";
import { clock } from "./format";

function nice(min, max, count = 4) {
  if (min === max) {
    min -= 1;
    max += 1;
  }
  const span = max - min;
  const step0 = span / count;
  const mag = 10 ** Math.floor(Math.log10(step0));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= step0) || step0;
  const lo = Math.floor(min / step) * step;
  const hi = Math.ceil(max / step) * step;
  const ticks = [];
  for (let v = lo; v <= hi + step / 2; v += step) ticks.push(+v.toFixed(10));
  return { lo, hi, ticks };
}

/**
 * Time-series line chart from recorded points only. Null values break the line
 * instead of being interpolated. series: [{ key, label, color, unit, digits }].
 */
export function LineChart({ points, series, height = 180, domain, xKey = "ts", band }) {
  const wrap = useRef(null);
  const [hover, setHover] = useState(null);
  const [W, setW] = useState(640);
  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setW(Math.max(240, Math.round(e.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const H = height;
  const pad = { l: 40, r: 10, t: 10, b: 22 };
  const data = useMemo(() => points.filter((p) => p[xKey] != null), [points, xKey]);
  const values = data.flatMap((p) => series.map((s) => p[s.key])).filter((v) => v != null && Number.isFinite(v));
  if (data.length < 2 || !values.length) return null;
  const y = nice(domain?.[0] ?? Math.min(...values), domain?.[1] ?? Math.max(...values));
  const x0 = data[0][xKey];
  const x1 = data.at(-1)[xKey];
  const sx = (t) => pad.l + ((t - x0) / Math.max(1, x1 - x0)) * (W - pad.l - pad.r);
  const sy = (v) => pad.t + (1 - (v - y.lo) / (y.hi - y.lo || 1)) * (H - pad.t - pad.b);
  const paths = series.map((s) => {
    let d = "";
    let pen = false;
    for (const p of data) {
      const v = p[s.key];
      if (v == null || !Number.isFinite(v)) {
        pen = false;
        continue;
      }
      d += (pen ? "L" : "M") + sx(p[xKey]).toFixed(1) + " " + sy(v).toFixed(1);
      pen = true;
    }
    return d;
  });
  const xticks = [0, 0.5, 1].map((f) => x0 + f * (x1 - x0));
  const onMove = (e) => {
    const r = wrap.current.getBoundingClientRect();
    const px = ((e.clientX - r.left) / r.width) * W;
    let best = 0;
    for (let i = 1; i < data.length; i++) if (Math.abs(sx(data[i][xKey]) - px) < Math.abs(sx(data[best][xKey]) - px)) best = i;
    setHover(best);
  };
  const h = hover == null ? null : data[hover];
  return (
    <div className="cx-chart-wrap" ref={wrap} onPointerMove={onMove} onPointerLeave={() => setHover(null)}>
      <svg className="cx-chart" viewBox={`0 0 ${W} ${H}`} style={{ height: H }} role="img" aria-label={series.map((s) => s.label).join(", ") + " over time"}>
        <g className="grid">
          {y.ticks.map((t) => (
            <line key={t} x1={pad.l} x2={W - pad.r} y1={sy(t)} y2={sy(t)} />
          ))}
        </g>
        {band && <rect x={pad.l} width={W - pad.l - pad.r} y={sy(band[1])} height={Math.max(0, sy(band[0]) - sy(band[1]))} fill="rgba(52,211,153,.05)" />}
        <g className="axis">
          {y.ticks.map((t) => (
            <text key={t} x={pad.l - 6} y={sy(t) + 3.5} textAnchor="end">
              {+t.toFixed(2)}
            </text>
          ))}
          {xticks.map((t, i) => (
            <text key={i} x={sx(t)} y={H - 5} textAnchor={i === 0 ? "start" : i === 2 ? "end" : "middle"}>
              {clock(t)}
            </text>
          ))}
        </g>
        {paths.map((d, i) => (
          <path key={series[i].key} d={d} fill="none" stroke={series[i].color} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
        ))}
        {h && <line className="hover-line" x1={sx(h[xKey])} x2={sx(h[xKey])} y1={pad.t} y2={H - pad.b} vectorEffect="non-scaling-stroke" />}
        {h &&
          series.map((s) =>
            h[s.key] == null ? null : <circle key={s.key} cx={sx(h[xKey])} cy={sy(h[s.key])} r="3.5" fill={s.color} stroke="#ffffff" strokeWidth="2" vectorEffect="non-scaling-stroke" />,
          )}
      </svg>
      {h && (
        <div className="cx-tip" style={{ left: (sx(h[xKey]) / W) * 100 + "%", top: 8 }}>
          <small>{clock(h[xKey])}</small>
          {series.map((s) => (
            <div key={s.key}>
              <span style={{ color: s.color }}>●</span> {s.label}: <b className="tnum">{h[s.key] == null ? "—" : (+h[s.key]).toFixed(s.digits ?? 1) + (s.unit || "")}</b>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function Legend({ series }) {
  return (
    <div className="cx-legend">
      {series.map((s) => (
        <span key={s.key}>
          <i style={{ background: s.color }} />
          {s.label}
          {s.unit ? " (" + s.unit.trim() + ")" : ""}
        </span>
      ))}
    </div>
  );
}

export function Ring({ value, size = 132, label, color }) {
  const r = 52;
  const c = 2 * Math.PI * r;
  const v = value == null ? 0 : Math.max(0, Math.min(100, value));
  return (
    <svg viewBox="0 0 120 120" width={size} height={size} role="img" aria-label={label + ": " + (value == null ? "unavailable" : Math.round(value) + " of 100")}>
      <circle cx="60" cy="60" r={r} fill="none" stroke="rgba(148,170,196,.12)" strokeWidth="9" />
      <circle cx="60" cy="60" r={r} fill="none" stroke={color} strokeWidth="9" strokeLinecap="round" strokeDasharray={(v / 100) * c + " " + c} transform="rotate(-90 60 60)" style={{ transition: "stroke-dasharray .6s ease" }} />
      <text x="60" y="62" textAnchor="middle" fill="#e7eef6" fontSize="28" fontWeight="600" style={{ fontVariantNumeric: "tabular-nums" }}>
        {value == null ? "—" : Math.round(value)}
      </text>
      <text x="60" y="82" textAnchor="middle" fill="#8494a8" fontSize="10.5">
        {label}
      </text>
    </svg>
  );
}
