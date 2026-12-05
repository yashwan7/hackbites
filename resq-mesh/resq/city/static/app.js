// City console: Leaflet map + incident list + dispatch detail, live over WebSocket.
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const time = (s) => new Date(s * 1000).toLocaleTimeString();
const HAZARD = { gas: "Toxic gas / smoke", fire: "FIRE", overload: "Electrical overload", distress: "Distress" };
let registry = null, incidents = {}, selected = null, rejected = [];

// ---- map (offline tiles served by the console itself) ----
const map = L.map("map", { zoomControl: true }).setView([12.92727, 77.52622], 14);
L.tileLayer("/tiles/{z}/{x}/{y}.png", { minZoom: 11, maxZoom: 16, attribution: "© OpenStreetMap contributors" }).addTo(map);
fetch("/api/tiles_available").then((r) => r.json()).then((d) => { if (!d.available) $("tileNote").style.display = "block"; });

const dot = (color, r = 8) => ({ radius: r, color: "#0f1419", weight: 2, fillColor: color, fillOpacity: 1 });
const layers = { registry: L.layerGroup().addTo(map), incidents: L.layerGroup().addTo(map), routes: L.layerGroup().addTo(map) };

function drawRegistry() {
  layers.registry.clearLayers();
  if (!registry) return;
  registry.hospitals.forEach((h) => L.circleMarker([h.lat, h.lon], dot("#4c9ffe", 8)).bindTooltip(`🏥 ${esc(h.name)}<br>ICU free ${h.icu_free}${h.burns_unit ? " · burns unit" : ""}`).addTo(layers.registry));
  registry.blood_banks.forEach((b) => L.circleMarker([b.lat, b.lon], dot("#c026d3", 6)).bindTooltip(`🩸 ${esc(b.name)}<br>O- ${b.units["O-"] || 0}`).addTo(layers.registry));
  registry.responders.forEach((r) => L.circleMarker([r.lat, r.lon], dot(r.status === "available" ? "#2fbf71" : "#8b9bab", 6)).bindTooltip(`${esc(r.id)} (${r.type}) · ${r.status}`).addTo(layers.registry));
  $("hosp").innerHTML = "<tr><th>Hospital</th><th>ICU</th><th>Beds</th><th>Burns</th></tr>" + registry.hospitals.map((h) =>
    `<tr><td>${esc(h.name)}</td><td>${h.icu_free}</td><td>${h.general_free}</td><td>${h.burns_unit ? "yes" : "-"}</td></tr>`).join("");
  $("banks").innerHTML = "<tr><th>Blood bank</th><th>O-</th><th>O+</th></tr>" + registry.blood_banks.map((b) =>
    `<tr><td>${esc(b.name)}</td><td>${b.units["O-"] || 0}</td><td>${b.units["O+"] || 0}</td></tr>`).join("");
}

function drawIncidents() {
  layers.incidents.clearLayers();
  const list = Object.values(incidents).sort((a, b) => b.received_at - a.received_at);
  list.forEach((i) => {
    if (i.status === "resolved") return;
    L.circleMarker([i.lat, i.lon], dot(i.severity >= 3 ? "#ef4444" : "#f2b632", 12))
      .bindTooltip(`SOS ${esc(i.sos_id)} · ${HAZARD[i.hazard] || i.hazard}`).on("click", () => select(i.sos_id)).addTo(layers.incidents);
  });
  const active = list.filter((i) => i.status !== "resolved").length;
  $("count").textContent = `${active} active incident${active === 1 ? "" : "s"}`;
  $("count").className = "pill " + (active ? "bad" : "ok");
  $("incidents").innerHTML = list.length ? list.map((i) => `
    <div class="inc sev${i.severity} ${i.status} ${selected === i.sos_id ? "sel" : ""}" data-id="${esc(i.sos_id)}">
      <b>${esc(HAZARD[i.hazard] || i.hazard)}</b> · building ${esc(i.bid)} · severity ${i.severity}
      <div class="t">${esc(i.sos_id)} · ${time(i.received_at)} · ${i.inside} inside · ${i.status}${i.retries ? ` · ${i.retries} retries` : ""}</div>
    </div>`).join("") : '<div class="t">Waiting for SOS…</div>';
  document.querySelectorAll(".inc").forEach((el) => (el.onclick = () => select(el.dataset.id)));
}

function select(id) {
  selected = id;
  const i = incidents[id];
  drawIncidents();
  layers.routes.clearLayers();
  if (!i) { $("detailCard").style.display = "none"; return; }
  const t = i.triage, h = t.hospital.chosen, b = t.blood_bank;
  const lines = [];
  t.responders.filter((r) => r.lat).forEach((r) => lines.push(L.polyline([[r.lat, r.lon], [i.lat, i.lon]], { color: "#2fbf71", weight: 3, dashArray: "6 6" })));
  if (h) lines.push(L.polyline([[i.lat, i.lon], [h.lat, h.lon]], { color: "#4c9ffe", weight: 4 }));
  if (b) lines.push(L.polyline([[b.lat, b.lon], [h ? h.lat : i.lat, h ? h.lon : i.lon]], { color: "#c026d3", weight: 2, dashArray: "2 6" }));
  lines.forEach((l) => l.addTo(layers.routes));
  map.fitBounds(L.featureGroup([L.marker([i.lat, i.lon]), ...lines]).getBounds().pad(0.25));
  const plan = i.plan ? `<span class="tag ${i.plan_source}">${i.plan_source === "ai" ? "AI briefing (local Ollama)" : "Rule template"}</span><pre class="plan">${esc(i.plan)}</pre>`
                      : '<div class="t">Writing briefing…</div>';
  $("detailCard").style.display = "block";
  $("detail").innerHTML = `
    <div><b>${esc(HAZARD[i.hazard] || i.hazard)}</b> · severity ${i.severity} · score ${i.score}/100 · ${i.inside} people inside</div>
    <div class="t">signed ✓ · ${esc(i.sos_id)} · ${i.lat.toFixed(5)}, ${i.lon.toFixed(5)}</div>
    <p><b>Hospital:</b> ${h ? `${esc(h.name)} · ${h.km} km · ETA ${h.eta_min} min · ICU free ${h.icu_free}` : "none available"}<br>
    <span class="t">${esc(t.hospital.reasons.join("; "))}${t.hospital.relaxed.length ? " · relaxed: " + esc(t.hospital.relaxed.join(", ")) : ""}</span></p>
    <p><b>Blood bank:</b> ${b ? `${esc(b.name)} · ${b.km} km · O- ${b.units["O-"] || 0}<br><span class="t">${esc(b.reason)}</span>` : "none"}</p>
    <p><b>Dispatched:</b> ${t.responders.map((r) => r.id ? `${esc(r.id)} (${r.type}, ETA ${r.eta_min} min)` : `${r.type}: none free`).join(", ")}<br>
    <span class="t">First unit on scene in ~${t.first_on_scene_min ?? "-"} min (assumes ${25} km/h city speed)</span></p>
    ${plan}
    ${i.status !== "resolved" ? `<button id="resolve">Mark resolved</button>` : `<div class="t">Resolved ${time(i.resolved_at)}</div>`}`;
  const btn = $("resolve");
  if (btn) btn.onclick = () => fetch(`/api/incidents/${encodeURIComponent(id)}/resolve`, { method: "POST" });
}

function drawRejected() {
  $("rejected").innerHTML = rejected.length ? rejected.slice(0, 10).map((r) =>
    `<div class="rej">✗ ${esc(r.reason)}<span class="t"> · ${esc(r.sos_id || "?")} · ${time(r.at)}</span></div>`).join("") : '<div class="t">None</div>';
}

function connect() {
  const ws = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws`);
  ws.onopen = () => { $("link").className = "pill ok"; $("link").textContent = "Link: live"; };
  ws.onmessage = (m) => {
    const { type, data } = JSON.parse(m.data);
    if (type === "hello") {
      registry = data.registry; incidents = {}; data.incidents.forEach((i) => (incidents[i.sos_id] = i));
      rejected = data.rejected; drawRegistry(); drawIncidents(); drawRejected();
    } else if (type === "registry") { registry = data; drawRegistry(); }
    else if (type === "incident") {
      const isNew = !incidents[data.sos_id];
      incidents[data.sos_id] = data;
      if (isNew || selected === data.sos_id) select(data.sos_id); else drawIncidents();
    } else if (type === "rejected") { rejected.unshift(data); drawRejected(); }
    else if (type === "reset") { incidents = {}; rejected = []; selected = null; layers.routes.clearLayers(); select(null); drawRejected(); }
  };
  ws.onclose = () => { $("link").className = "pill bad"; $("link").textContent = "Link: reconnecting"; setTimeout(connect, 2000); };
}

$("resetDemo").onclick = () => { if (confirm("Clear all incidents and restore the registry?")) fetch("/api/reset", { method: "POST" }); };
connect();
