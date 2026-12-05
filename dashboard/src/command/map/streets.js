import L from "leaflet";
import streetURL from "../../data/streets.json?url";

// Offline vector street extract (OpenFreeMap / OpenMapTiles, © OpenStreetMap contributors).
// Drawn on a canvas in Web Mercator at any zoom, with no external tile requests.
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
// Render the vector extract in Web Mercator at any zoom, without external tile requests.
export const Streets = L.Layer.extend({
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
          ctx.fillStyle = layer === "water" ? "#0c2a3d" : "#0d1f26";
          if (layer === "waterway") {
            ctx.strokeStyle = "#16405a";
            ctx.lineWidth = 1;
            ctx.stroke(path);
          } else ctx.fill(path);
        }
      }
    }
    for (const [path, major] of lines.sort((a, b) => a[1] - b[1])) {
      ctx.lineWidth =
        (major ? 2.8 : 1.05) * Math.min(2, Math.max(0.7, scale / 3));
      ctx.strokeStyle = major ? "#3b4d63" : "#1e2a3a";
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
      ctx.strokeStyle = "#070b12";
      ctx.lineWidth = 4;
      ctx.fillStyle = place ? "#9fb0c3" : "#6f8197";
      const label = place ? name.toUpperCase() : name;
      ctx.strokeText(label, 0, 0);
      ctx.fillText(label, 0, 0);
      ctx.restore();
    }
  },
});
