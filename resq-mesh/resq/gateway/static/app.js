// Building dashboard: live over WebSocket, falls back to polling /api/state if the socket drops.
const $ = (id) => document.getElementById(id);
const COLORS = { safe: "#2fbf71", warn: "#f2b632", danger: "#ef4444" };
const HAZARD = { gas: "Toxic gas / smoke", fire: "FIRE", overload: "Electrical overload", distress: "Distress sound", reset: "Reset" };
const time = (s) => new Date(s * 1000).toLocaleTimeString();
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
let alerts = [], sos = {};

function bandOf(score) { return score >= 70 ? "safe" : score >= 50 ? "warn" : "danger"; }

function renderEnv(e) {
  if (!e) return;
  const b = e.band || bandOf(e.score);
  $("scoreText").textContent = e.score;
  $("arc").setAttribute("stroke-dasharray", `${e.score} 100`);
  $("arc").setAttribute("stroke", COLORS[b]);
  $("bandText").textContent = { safe: "Safe", warn: "Ventilate", danger: "DANGER" }[b];
  $("bandText").style.color = COLORS[b];
  $("mq135").textContent = e.mq135.toFixed(2);
  $("mq3").textContent = e.mq3.toFixed(2);
  $("temp").textContent = e.temp.toFixed(1);
  $("hum").textContent = Math.round(e.hum);
  $("sound").textContent = e.sound;
  $("lux").textContent = e.lux;
  $("flame").textContent = e.flame ? "YES" : "no";
  $("flame").style.color = e.flame ? COLORS.danger : "";
  if (e.relay_on !== undefined) {
    $("relay").textContent = e.relay_on ? "ON" : "CUT";
    $("relay").style.color = e.relay_on ? "" : COLORS.danger;
  }
  pushChart(e);
}

function renderPower(p) {
  if (!p) return;
  $("amps").textContent = p.amps.toFixed(2);
  $("amps").style.color = p.overload ? COLORS.danger : "";
}

function renderPeople(p) {
  if (!p) return;
  $("inside").textContent = p.inside ?? "—";
  if (p.event) $("lastTap").textContent = `last: ${p.event} · tag #${esc(p.tag_hash)} · ${time(p.ts)}`;
}

function renderNodes(nodes) {
  $("nodes").innerHTML = Object.entries(nodes || {}).map(([n, v]) => {
    const cls = v.status === "online" ? "ok" : v.status === "stale" ? "warn" : "bad";
    return `<span class="pill ${cls}">${esc(n.toUpperCase())}: ${esc(v.status)}</span>`;
  }).join("");
}

function renderInternet(online) {
  const el = $("internet");
  if (online === null || online === undefined) { el.className = "pill"; el.textContent = "Internet: checking"; return; }
  el.className = "pill " + (online ? "ok" : "bad");
  el.textContent = online ? "Internet: ONLINE" : "Internet: OFFLINE · local mesh running";
}

function renderAlerts() {
  const active = alerts.find((a) => a.hazard !== "reset");
  const latest = alerts[0];
  const banner = $("banner");
  if (latest && latest.hazard !== "reset" && latest.level >= 1) {
    banner.className = "banner show " + (latest.level >= 2 ? "danger" : "warn");
    banner.textContent = `${HAZARD[latest.hazard] || latest.hazard} · level ${latest.level} · ${latest.actions.join(" · ")}`;
  } else banner.className = "banner";
  $("alerts").innerHTML = alerts.length ? alerts.slice(0, 20).map((a) =>
    `<li><b>${esc(HAZARD[a.hazard] || a.hazard)}</b> · level ${a.level}<br>${esc((a.actions || []).join(", "))}<div class="t">${time(a.received_at || a.ts)}</div></li>`
  ).join("") : '<li class="t">No alerts</li>';
  return active;
}

function renderSos() {
  const list = Object.values(sos).sort((a, b) => b.first_sent - a.first_sent);
  $("sosList").innerHTML = list.length ? list.slice(0, 10).map((s) => {
    const ack = s.ack;
    const status = s.status === "acknowledged"
      ? `<span class="sos-ok">Help acknowledged · ETA ${ack.eta_min} min</span><br>Hospital: ${esc(ack.hospital)}<br>Blood bank: ${esc(ack.blood_bank)}<br>Units: ${esc((ack.responders || []).join(", "))}`
      : `<span class="sos-wait">Sending… (${s.sends} tries)</span>`;
    return `<li><b>${esc(HAZARD[s.hazard] || s.hazard)}</b> · severity ${s.severity} · ${s.verified ? "signed ✓" : "UNSIGNED ✗"}<br>${status}<div class="t">${esc(s.sos_id)} · ${time(s.first_sent)}</div></li>`;
  }).join("") : '<li class="t">No SOS sent</li>';
}

// ---- chart ----
const chart = new Chart($("chart"), {
  type: "line",
  data: { labels: [], datasets: [
    { label: "Health score", data: [], borderColor: "#4c9ffe", yAxisID: "y", tension: 0.25, pointRadius: 0 },
    { label: "Smoke (x clean)", data: [], borderColor: "#ef4444", yAxisID: "y2", tension: 0.25, pointRadius: 0 },
    { label: "Fumes (x clean)", data: [], borderColor: "#f2b632", yAxisID: "y2", tension: 0.25, pointRadius: 0 },
  ] },
  options: {
    animation: false, responsive: true, maintainAspectRatio: false,
    scales: {
      x: { ticks: { color: "#8b9bab", maxTicksLimit: 6 }, grid: { color: "#22303c" } },
      y: { min: 0, max: 100, ticks: { color: "#8b9bab" }, grid: { color: "#22303c" }, title: { display: true, text: "score", color: "#8b9bab" } },
      y2: { position: "right", min: 0, suggestedMax: 3, ticks: { color: "#8b9bab" }, grid: { display: false }, title: { display: true, text: "x clean air", color: "#8b9bab" } },
    },
    plugins: { legend: { labels: { color: "#e8eef4" } } },
  },
});
$("chart").parentElement.style.height = "300px";

function pushChart(e, label) {
  const d = chart.data;
  d.labels.push(label || new Date().toLocaleTimeString());
  d.datasets[0].data.push(e.score);
  d.datasets[1].data.push(e.mq135);
  d.datasets[2].data.push(e.mq3);
  if (d.labels.length > 300) { d.labels.shift(); d.datasets.forEach((s) => s.data.shift()); }
  chart.update("none");
}

async function loadHistory() {
  const h = await (await fetch("/api/history?minutes=5")).json();
  h.forEach((p) => pushChart(p, new Date(p.t * 1000).toLocaleTimeString()));
}

function applyState(s) {
  $("bid").textContent = s.building;
  renderEnv(s.env ? { ...s.env, band: s.band } : null);
  renderPower(s.power); renderPeople(s.people); renderNodes(s.nodes); renderInternet(s.internet);
  alerts = s.alerts || []; renderAlerts();
  sos = {}; (s.sos || []).forEach((x) => (sos[x.sos_id] = x)); renderSos();
}

// ---- live connection ----
let ws, pollTimer;
function connect() {
  ws = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws`);
  ws.onopen = () => { $("link").className = "pill ok"; $("link").textContent = "Gateway link: live"; clearInterval(pollTimer); };
  ws.onmessage = (m) => {
    const { type, data } = JSON.parse(m.data);
    if (type === "hello") applyState(data);
    else if (type === "env") renderEnv(data);
    else if (type === "power") renderPower(data);
    else if (type === "people") renderPeople(data);
    else if (type === "nodes") renderNodes(data);
    else if (type === "internet") renderInternet(data.online);
    else if (type === "alert") { alerts.unshift(data); alerts = alerts.slice(0, 50); renderAlerts(); }
    else if (type === "sos") { sos[data.sos_id] = data; renderSos(); }
  };
  ws.onclose = () => {
    $("link").className = "pill bad"; $("link").textContent = "Gateway link: reconnecting";
    clearInterval(pollTimer);
    pollTimer = setInterval(async () => { try { applyState(await (await fetch("/api/state")).json()); } catch (e) {} }, 2000);
    setTimeout(connect, 2000);
  };
}

$("reset").onclick = () => fetch("/api/reset", { method: "POST" });
loadHistory().finally(connect);
