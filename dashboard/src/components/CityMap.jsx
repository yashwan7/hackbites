import { useEffect, useRef, useState } from "react";

import L from "leaflet";
import "leaflet/dist/leaflet.css";
import {
  Ambulance,
  Building2,
  Cross,
  Droplet,
  Pill,
  LocateFixed,
  Plus,
  Minus,
  Siren,
  Layers,
} from "lucide-react";
import streetURL from "../data/streets.json?url";
let streets = {};
let loading;
function loadStreets() {
  return (loading ??= fetch(streetURL)
    .then((r) => r.json())
    .then((data) => {
      streets = data;
    })
    .catch(() => {
      loading = null;
    }));
}
import {
  VERIFIED_MEDICAL_SHOPS as shops,
  haversineDistanceKm as distance,
} from "../data/demoAmbulanceFixtures";

const types = {
  room: [Building2, "Building", "#41e1cc"],
  hospital: [Cross, "Hospitals", "#65a6ff"],
  blood: [Droplet, "Blood banks", "#ff6887"],
  pharmacy: [Pill, "Pharmacies", "#bc96ff"],
  ambulance: [Ambulance, "Ambulances", "#ffba61"],
  sos: [Siren, "SOS", "#ff535e"],
};
// Render the vector extract in Web Mercator at any zoom, without external tile requests.
const Streets = L.Layer.extend({
  onAdd(map) {
    this.map = map;
    this.canvas = L.DomUtil.create(
      "canvas",
      "street-canvas",
      map.getPanes().tilePane,
    );
    map.on("moveend resize zoomend", this.draw, this);
    this.draw();
    loadStreets().then(() => {
      if (this.canvas.isConnected) this.draw();
    });
  },
  onRemove(map) {
    map.off("moveend resize zoomend", this.draw, this);
    this.canvas.remove();
  },
  draw() {
    const m = this.map,
      size = m.getSize(),
      pad = size.multiplyBy(0.5).round(),
      start = pad.multiplyBy(-1),
      origin = m.getPixelBounds().min.subtract(pad);
    const c = this.canvas,
      scale = 2 ** (m.getZoom() - 13),
      r = Math.min(devicePixelRatio, 2),
      w = size.x * 2,
      h = size.y * 2;
    L.DomUtil.setPosition(c, m.containerPointToLayerPoint(start));
    c.width = w * r;
    c.height = h * r;
    c.style.width = w + "px";
    c.style.height = h + "px";
    const ctx = c.getContext("2d");
    ctx.scale(r, r);
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    const labels = [],
      lines = [];
    for (const [id, features] of Object.entries(streets)) {
      const [x, y] = id.split("-").map(Number),
        a = x * 256 * scale - origin.x,
        b = y * 256 * scale - origin.y;
      if (
        a > w + 100 ||
        b > h + 100 ||
        a + 256 * scale < -100 ||
        b + 256 * scale < -100
      )
        continue;
      const xy = ([u, v]) => [a + (u * scale) / 16, b + (v * scale) / 16];
      for (const [layer, kind, type, points, name] of features) {
        if (layer === "place") {
          if (type === "Point") labels.push([...xy(points), name, 0, true]);
          continue;
        }
        const groups =
          type === "MultiPolygon"
            ? points.flat()
            : type === "LineString"
              ? [points]
              : points;
        for (const pts of groups) {
          if (!Array.isArray(pts[0])) continue;
          const road = layer === "transportation",
            major = [
              "motorway",
              "trunk",
              "primary",
              "secondary",
              "tertiary",
            ].includes(kind);
          if (layer === "transportation_name") {
            const [u, v] = xy(pts[0]),
              [j, k] = xy(pts.at(-1));
            if (Math.hypot(j - u, k - v) > 110)
              labels.push([
                (u + j) / 2,
                (v + k) / 2,
                name,
                Math.atan((k - v) / (j - u)),
                false,
              ]);
            continue;
          }
          const path = new Path2D();
          pts.forEach((p, i) =>
            i ? path.lineTo(...xy(p)) : path.moveTo(...xy(p)),
          );
          if (road) {
            lines.push([path, major]);
            continue;
          }
          ctx.fillStyle = layer === "water" ? "#144a64" : "#153734";
          if (layer === "waterway") {
            ctx.strokeStyle = "#22506b";
            ctx.lineWidth = 1;
            ctx.stroke(path);
          } else ctx.fill(path);
        }
      }
    }
    for (const [path, major] of lines.sort((a, b) => a[1] - b[1])) {
      ctx.lineWidth =
        (major ? 2.8 : 1.05) * Math.min(2, Math.max(0.7, scale / 3));
      ctx.strokeStyle = major ? "#526479" : "#303f51";
      ctx.stroke(path);
    }
    const used = [];
    for (const [x, y, name, angle, place] of labels.sort(
      (a, b) => b[4] - a[4],
    )) {
      if (used.some(([a, b]) => Math.abs(a - x) < 145 && Math.abs(b - y) < 64))
        continue;
      used.push([x, y]);
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(angle);
      ctx.textAlign = "center";
      ctx.font = place ? "600 12px system-ui" : "11px system-ui";
      ctx.strokeStyle = "#101c28";
      ctx.lineWidth = 4;
      ctx.fillStyle = place ? "#b3c1cf" : "#9aaaba";
      const label = place ? name.toUpperCase() : name;
      ctx.strokeText(label, 0, 0);
      ctx.fillText(label, 0, 0);
      ctx.restore();
    }
  },
});
export function resources(d) {
  const { lat, lng } = d.room.incident?.capsule.gps || d.room.location,
    group = d.room.incident?.blood_group;
  const banks = d.blood.facilities
    .map((b) => ({
      ...b,
      kind: "blood",
      units: group
        ? d.blood.inventory.filter(
            (u) =>
              u.bank_id === b.bank_id &&
              u.blood_group_display === group &&
              u.status === "AVAILABLE_RELEASED",
          ).length
        : b.available_units_count,
    }))
    .sort(
      (a, b) =>
        distance(lat, lng, a.lat, a.lng) - distance(lat, lng, b.lat, b.lng),
    );
  return {
    banks,
    hospitals: d.dispatch.hospitals.map((h) => ({ ...h, kind: "hospital" })),
    shops: shops.map((s, i) => ({
      ...s,
      kind: "pharmacy",
      stock: ["Oxygen kits", "Burn kits", "Inhalers"]
        .map((name, j) => name + " " + ((i * 3 + j * 5) % 11))
        .join(" · "),
    })),
    units: d.dispatch.ambulances.map((a) => ({
      ...a,
      kind: "ambulance",
      name: a.callsign,
    })),
  };
}
export default function CityMap({ d, onSOS }) {
  const host = useRef(null),
    map = useRef(null),
    layer = useRef(null),
    [hidden, setHidden] = useState([]),
    [menu, setMenu] = useState(false);
  const { room: s } = d,
    inc = s.incident,
    { lat, lng } = inc?.capsule.gps || s.location;
  const callback = useRef(onSOS);
  callback.current = onSOS;
  useEffect(() => {
    const m = L.map(host.current, {
      center: [lat, lng],
      zoom: 15,
      minZoom: 11,
      maxZoom: 18,
      zoomControl: false,
      attributionControl: false,
      zoomAnimation: false,
    });
    map.current = m;
    new Streets().addTo(m);
    layer.current = L.layerGroup().addTo(m);
    const observer = new ResizeObserver(() => m.invalidateSize());
    observer.observe(host.current);
    return () => {
      observer.disconnect();
      m.remove();
    };
  }, [lat, lng]);
  const symbols = useRef(null);
  const signature = JSON.stringify([
    lat,
    lng,
    s.hazard_state,
    s.score == null ? null : s.score < 70,
    inc,
    d.dispatch.ambulances,
    d.blood,
    hidden,
  ]);
  useEffect(() => {
    const group = layer.current;
    group.clearLayers();
    const { banks, hospitals, shops, units } = resources(d),
      match = banks.find((b) => b.units > 0);
    const danger = s.hazard_state.startsWith("CRITICAL");
    const color = danger
      ? "#ff596b"
      : s.score == null
        ? "#aab9cb"
        : s.score < 70
          ? "#ffc063"
          : "#41e1cc";
    L.circle([lat, lng], {
      radius: 340,
      color,
      weight: 1,
      dashArray: "5 7",
      fillOpacity: 0.05,
      interactive: false,
    }).addTo(group);
    if (inc)
      for (const target of [hospitals[0], inc.blood_group && match].filter(
        Boolean,
      )) {
        L.polyline(
          [
            [lat, lng],
            [target.lat, target.lng],
          ],
          {
            weight: 2,
            color: types[target.kind][2],
            dashArray: "6 6",
            interactive: false,
          },
        ).addTo(group);
      }
    const pins = [
      ...hospitals,
      ...banks,
      ...shops,
      ...units,
      { lat, lng, kind: "room", name: "Room A · BreatheNet" },
      ...(inc
        ? [
            {
              ...inc.capsule.gps,
              kind: "sos",
              name: "Open SOS · View response",
            },
          ]
        : []),
    ];
    for (const p of pins) {
      if (hidden.includes(p.kind)) continue;
      const [, label, tint] = types[p.kind],
        main = p.kind === "room",
        alarm = p.kind === "sos",
        highlight =
          inc && (p === hospitals[0] || (inc.blood_group && p === match));
      const html = document.createElement("span");
      html.className =
        "pin" + (main ? " homePin" : "") + (highlight ? " highlight" : "");
      html.style.setProperty("--pin", main ? color : tint);
      html.append(
        symbols.current
          .querySelector('[data-symbol="' + p.kind + '"] svg')
          .cloneNode(true),
      );
      const marker = L.marker([p.lat, p.lng], {
        title: p.name,
        alt: p.name,
        zIndexOffset: alarm ? 1200 : main ? 1000 : highlight ? 800 : 0,
        icon: L.divIcon({
          className: "mapPin",
          html,
          iconSize: [32, 32],
          iconAnchor: alarm ? [-10, 50] : [16, 16],
        }),
      }).addTo(group);
      const detail = document.createElement("div");
      detail.textContent =
        p.name +
        " · " +
        (main
          ? s.hazard_state.replaceAll("_", " ")
          : p.kind === "hospital"
            ? p.icu_available + " ICU beds · " + p.eta_mins + " min"
            : p.kind === "blood"
              ? p.units + " listed units " + (inc?.blood_group || "")
              : p.stock || p.status || label);
      marker.bindPopup(detail);
      if (alarm) marker.on("click", () => callback.current());
    }
  }, [signature]);
  return (
    <section className="map panel">
      <div hidden ref={symbols}>
        {Object.entries(types).map(([kind, [Icon]]) => (
          <span key={kind} data-symbol={kind}>
            <Icon strokeWidth={2.5} />
          </span>
        ))}
      </div>
      <div className="panelHead">
        <h2>Response map</h2>
        <button className="small" onClick={() => setMenu(!menu)}>
          <Layers />
          Layers
        </button>
      </div>
      <div className="mapBody">
        <div
          ref={host}
          className="mapHost"
          aria-label="Offline RR Nagar response map"
        />
        <div className="mapTools">
          <button aria-label="Zoom in" onClick={() => map.current.zoomIn()}>
            <Plus />
          </button>
          <button aria-label="Zoom out" onClick={() => map.current.zoomOut()}>
            <Minus />
          </button>
          <button
            aria-label="Recenter map"
            onClick={() => map.current.setView([lat, lng], 15)}
          >
            <LocateFixed />
          </button>
        </div>
        {menu && (
          <div className="layers">
            {Object.entries(types)
              .filter(([k]) => !["room", "sos"].includes(k))
              .map(([k, [, name]]) => (
                <label key={k}>
                  <input
                    type="checkbox"
                    checked={!hidden.includes(k)}
                    onChange={() =>
                      setHidden(
                        hidden.includes(k)
                          ? hidden.filter((x) => x !== k)
                          : [...hidden, k],
                      )
                    }
                  />
                  {name}
                </label>
              ))}
          </div>
        )}
        <span className="mapTag">
          LOCAL MAP · {lat.toFixed(4)}° N &nbsp; {lng.toFixed(4)}° E
        </span>
        <small className="attribution">
          <a href="https://openfreemap.org/">OpenFreeMap</a> · OpenMapTiles ·{" "}
          <a href="https://www.openstreetmap.org/copyright">
            © OpenStreetMap contributors
          </a>
        </small>
      </div>
      <div className="legend">
        {Object.entries(types)
          .slice(0, 5)
          .map(([k, [I, label, color]]) => (
            <span key={k} style={{ opacity: hidden.includes(k) ? 0.4 : 1 }}>
              <I color={color} />
              {label}
            </span>
          ))}
      </div>
    </section>
  );
}
