import { useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { Ambulance, Building2, Crosshair, Droplet, Globe, Hospital, Layers, Maximize2, Minus, Pill, Plus, Siren } from "lucide-react";
import { Streets } from "./streets";
import { km } from "../format";

export const KINDS = {
  hospital: { label: "Hospitals", color: "#60a5fa", Icon: Hospital },
  pharmacy: { label: "Pharmacies", color: "#a78bfa", Icon: Pill },
  blood: { label: "Blood banks", color: "#fb7185", Icon: Droplet },
  ambulance: { label: "Ambulances", color: "#fbbf24", Icon: Ambulance },
};
// Marker icons are rendered once into SVG markup for Leaflet's HTML pins.
function toMarkup(I) {
  const el = document.createElement("div");
  const root = createRoot(el);
  flushSync(() => root.render(<I strokeWidth={2.4} />));
  const html = el.innerHTML;
  root.unmount();
  return html;
}
let svgCache;
const icons = () =>
  (svgCache ??= Object.fromEntries(
    [...Object.entries(KINDS).map(([k, v]) => [k, v.Icon]), ["incident", Siren], ["building", Building2]].map(([k, I]) => [k, toMarkup(I)]),
  ));

const BUSY = new Set(["DISPATCHED", "EN ROUTE", "EN_ROUTE", "ON SCENE", "ON_SCENE", "TRANSPORTING", "ACCEPTED", "OFFLINE"]);
export const unitState = (u) =>
  u.assigned ? "assigned" : u.offer ? "offered" : u.stale_gps || u.status === "OFFLINE" ? "offline" : BUSY.has(u.status) ? "busy" : "available";

function pinHtml(item, { selected, highlight, dim }) {
  const cls = ["cx-pin", "k-" + item.kind];
  if (selected) cls.push("sel");
  if (highlight) cls.push("hl");
  if (dim) cls.push("dim");
  if (item.kind === "ambulance") cls.push("u-" + unitState(item));
  return `<span class="${cls.join(" ")}" style="--c:${KINDS[item.kind].color}">${icons()[item.kind]}</span>`;
}

const tileURL = "https://tile.openstreetmap.org/{z}/{x}/{y}.png";

export default function CommandMap({ data, layers, setLayers, visible, selected, onSelect, highlight }) {
  const host = useRef(null);
  const map = useRef(null);
  const group = useRef(null);
  const overlay = useRef(null);
  const tiles = useRef(null);
  const [zoom, setZoom] = useState(15);
  const [menu, setMenu] = useState(false);
  const [online, setOnline] = useState(false);
  const [tileError, setTileError] = useState(false);
  const anchor = data.anchor;
  const select = useRef(onSelect);
  select.current = onSelect;

  useEffect(() => {
    const m = L.map(host.current, {
      center: [anchor.lat, anchor.lng],
      zoom: 15,
      minZoom: 11,
      maxZoom: 18,
      zoomControl: false,
      attributionControl: false,
      zoomSnap: 0.5,
    });
    map.current = m;
    new Streets().addTo(m);
    overlay.current = L.layerGroup().addTo(m);
    group.current = L.layerGroup().addTo(m);
    m.on("zoomend", () => setZoom(m.getZoom()));
    const ro = new ResizeObserver(() => m.invalidateSize());
    ro.observe(host.current);
    return () => {
      ro.disconnect();
      m.remove();
    };
    // The map is created once; recentring is explicit through the controls.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const m = map.current;
    if (!online) {
      tiles.current?.remove();
      tiles.current = null;
      return;
    }
    setTileError(false);
    tiles.current = L.tileLayer(tileURL, { maxZoom: 19, className: "cx-tiles", crossOrigin: true })
      .on("tileerror", () => setTileError(true))
      .addTo(m);
  }, [online]);

  const items = useMemo(
    () =>
      [...data.hospitals, ...data.pharmacies, ...data.blood_banks, ...data.ambulances].filter((x) => layers.has(x.kind)),
    [data, layers],
  );
  const sel = selected && [...data.hospitals, ...data.pharmacies, ...data.blood_banks, ...data.ambulances].find((x) => x.kind === selected.kind && x.id === selected.id);

  // Anchor, radius rings and the selected route.
  useEffect(() => {
    const g = overlay.current;
    g.clearLayers();
    const inc = !!data.incident;
    const tint = inc ? "#f87171" : "#2dd4bf";
    for (const r of [1000, 3000])
      L.circle([anchor.lat, anchor.lng], {
        radius: r,
        color: tint,
        weight: 1,
        opacity: r === 1000 ? 0.45 : 0.22,
        dashArray: "4 8",
        fill: r === 1000,
        fillOpacity: 0.035,
        interactive: false,
      }).addTo(g);
    L.marker([anchor.lat, anchor.lng], {
      zIndexOffset: 2000,
      keyboard: false,
      title: anchor.label,
      icon: L.divIcon({
        className: "cx-divicon",
        html: `<span class="cx-anchor ${inc ? "inc" : ""}">${icons()[inc ? "incident" : "building"]}</span>`,
        iconSize: [40, 40],
        iconAnchor: [20, 20],
      }),
    })
      .bindTooltip(anchor.label, { direction: "top", offset: [0, -16], className: "cx-tooltip" })
      .addTo(g);
    if (sel) {
      const color = KINDS[sel.kind].color;
      L.polyline(
        [
          [anchor.lat, anchor.lng],
          [sel.lat, sel.lng],
        ],
        { color, weight: 3, opacity: 0.9, dashArray: "2 8", lineCap: "round", interactive: false },
      ).addTo(g);
      const mid = [(anchor.lat + sel.lat) / 2, (anchor.lng + sel.lng) / 2];
      L.marker(mid, {
        interactive: false,
        keyboard: false,
        icon: L.divIcon({
          className: "cx-divicon",
          html: `<span class="cx-routetag" style="--c:${color}">${km(sel.distance_km)} · ~${sel.eta_min_est} min</span>`,
          iconSize: [0, 0],
        }),
      }).addTo(g);
    }
  }, [anchor.lat, anchor.lng, anchor.label, data.incident, sel]);

  // Markers with simple screen-space clustering below street level.
  useEffect(() => {
    const m = map.current;
    const g = group.current;
    g.clearLayers();
    const cluster = zoom < 14.75;
    const placed = [];
    const ordered = [...items].sort((a, b) => (selected?.id === b.id) - (selected?.id === a.id) || (highlight.has(b.id) - highlight.has(a.id)));
    for (const it of ordered) {
      const isSel = selected?.kind === it.kind && selected?.id === it.id;
      const pt = m.project([it.lat, it.lng], zoom);
      const hit = cluster && !isSel && placed.find((c) => !c.pinned && Math.hypot(c.pt.x - pt.x, c.pt.y - pt.y) < 36);
      if (hit) hit.members.push(it);
      else placed.push({ pt, members: [it], pinned: isSel });
    }
    for (const c of placed) {
      if (c.members.length === 1) {
        const it = c.members[0];
        const isSel = selected?.kind === it.kind && selected?.id === it.id;
        L.marker([it.lat, it.lng], {
          title: it.name,
          alt: it.name,
          riseOnHover: true,
          zIndexOffset: isSel ? 1500 : highlight.has(it.id) ? 900 : it.kind === "ambulance" ? 300 : 0,
          icon: L.divIcon({
            className: "cx-divicon",
            html: pinHtml(it, { selected: isSel, highlight: highlight.has(it.id), dim: visible && !visible.has(it.id) }),
            iconSize: [34, 34],
            iconAnchor: [17, 17],
          }),
        })
          .bindTooltip(it.name, { direction: "top", offset: [0, -14], className: "cx-tooltip" })
          .on("click", () => select.current(it.kind, it.id))
          .addTo(g);
      } else {
        const kinds = [...new Set(c.members.map((x) => x.kind))];
        const color = kinds.length === 1 ? KINDS[kinds[0]].color : "#94a3b8";
        const lat = c.members.reduce((s, x) => s + x.lat, 0) / c.members.length;
        const lng = c.members.reduce((s, x) => s + x.lng, 0) / c.members.length;
        L.marker([lat, lng], {
          title: c.members.length + " resources",
          icon: L.divIcon({
            className: "cx-divicon",
            html: `<span class="cx-cluster" style="--c:${color}">${c.members.length}</span>`,
            iconSize: [38, 38],
            iconAnchor: [19, 19],
          }),
        })
          .bindTooltip(c.members.map((x) => x.name).slice(0, 5).join("<br>") + (c.members.length > 5 ? "<br>…" : ""), { className: "cx-tooltip", direction: "top" })
          .on("click", () => m.fitBounds(L.latLngBounds(c.members.map((x) => [x.lat, x.lng])).pad(0.6), { maxZoom: 17 }))
          .addTo(g);
      }
    }
  }, [items, zoom, selected, highlight, visible]);

  // Bring the selected resource into view without jumping when it is already visible.
  useEffect(() => {
    if (!sel) return;
    const m = map.current;
    const bounds = L.latLngBounds([
      [anchor.lat, anchor.lng],
      [sel.lat, sel.lng],
    ]);
    // Leave room for the detail panel that overlays the right side of the map on wide screens.
    const wide = window.innerWidth > 1100;
    m.flyToBounds(bounds, { maxZoom: 16.5, duration: 0.6, paddingTopLeft: [60, 70], paddingBottomRight: [wide ? 400 : 60, 60] });
  }, [sel, anchor.lat, anchor.lng]);

  const fitAll = () => {
    const pts = items.map((x) => [x.lat, x.lng]).concat([[anchor.lat, anchor.lng]]);
    map.current.fitBounds(L.latLngBounds(pts).pad(0.15), { maxZoom: 16 });
  };

  return (
    <div className="cx-map">
      <div ref={host} className="cx-maphost" role="application" aria-label="City command map of RR Nagar resources" />
      <div className="cx-maptools">
        <button className="btn-icon" aria-label="Zoom in" title="Zoom in" onClick={() => map.current.zoomIn()}>
          <Plus />
        </button>
        <button className="btn-icon" aria-label="Zoom out" title="Zoom out" onClick={() => map.current.zoomOut()}>
          <Minus />
        </button>
        <button className="btn-icon" aria-label={data.incident ? "Locate incident" : "Locate building"} title={data.incident ? "Locate incident" : "Locate building"} onClick={() => map.current.flyTo([anchor.lat, anchor.lng], 16, { duration: 0.6 })}>
          <Crosshair />
        </button>
        <button className="btn-icon" aria-label="Show all resources" title="Show all resources" onClick={fitAll}>
          <Maximize2 />
        </button>
        <button className="btn-icon" aria-label="Map layers" title="Map layers" aria-expanded={menu} onClick={() => setMenu(!menu)}>
          <Layers />
        </button>
      </div>
      {menu && (
        <div className="cx-layers" role="group" aria-label="Map layers">
          <b>Resource layers</b>
          {Object.entries(KINDS).map(([k, v]) => (
            <label key={k}>
              <input
                type="checkbox"
                checked={layers.has(k)}
                onChange={() => {
                  const next = new Set(layers);
                  if (next.has(k)) next.delete(k);
                  else next.add(k);
                  setLayers(next);
                }}
              />
              <i style={{ background: v.color }} />
              {v.label}
            </label>
          ))}
          <b>Base map</b>
          <label>
            <input type="checkbox" checked={online} onChange={() => setOnline(!online)} />
            <Globe size={13} />
            Online detail tiles
          </label>
          <small>{online ? (tileError ? "Online tiles unavailable. Offline streets still shown." : "Uses tile.openstreetmap.org when internet is available.") : "Offline street extract only."}</small>
        </div>
      )}
      <div className="cx-maplegend">
        {Object.entries(KINDS).map(([k, v]) => (
          <span key={k} style={{ opacity: layers.has(k) ? 1 : 0.35 }}>
            <i style={{ background: v.color }} />
            {v.label}
          </span>
        ))}
        <span>
          <i className={data.incident ? "inc" : "home"} />
          {data.incident ? "Open SOS" : "Building"}
        </span>
      </div>
      <div className="cx-mapcoord mono">
        {anchor.lat.toFixed(4)}° N · {anchor.lng.toFixed(4)}° E · {online && !tileError ? "Online tiles" : "Offline map"}
      </div>
      <small className="cx-attrib">
        <a href="https://openfreemap.org/" target="_blank" rel="noreferrer">OpenFreeMap</a> · OpenMapTiles ·{" "}
        <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">© OpenStreetMap</a>
      </small>
    </div>
  );
}
