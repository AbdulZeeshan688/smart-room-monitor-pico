// Smart Room dashboard
// 1) loads the saved readings with GET /api/readings
// 2) opens a WebSocket to /ws and adds every new reading the moment the Pico POSTs it

// Backend address. Empty = the same server that serves this page (local use).
// When the frontend is hosted elsewhere (e.g. Netlify), set window.SMARTROOM_API before this script.
const API = window.SMARTROOM_API || "";
const TEMP_LIMIT = 30;           // same limits as main.py on the Pico
const SOUND_LIMIT = 60;
const DIAL_MIN = 10, DIAL_MAX = 40;
const STALE_AFTER = 60;          // seconds without data before showing a warning
const GAP = 60;                  // seconds between readings that count as "Pico was offline"

let readings = [];               // all readings, oldest first
let rangeSecs = 3600;            // time range shown in the charts (?range=900 / 3600 / 21600 / all in the URL)
let charts = {};

const $ = (id) => document.getElementById(id);

// ---------- time helpers ----------
// SQLite stores UTC as "YYYY-MM-DD HH:MM:SS"
const toDate = (r) => new Date(r.created_at.replace(" ", "T") + "Z");
const hhmmss = (d) => d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
const hhmm = (d) => d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

function ago(date) {
  const s = Math.max(0, Math.round((Date.now() - date) / 1000));
  if (s < 60) return "just now";
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  return date.toLocaleDateString([], { day: "numeric", month: "short" });
}

// ---------- data ----------
async function loadReadings() {
  const res = await fetch(`${API}/api/readings?limit=1000`);
  const rows = await res.json();
  readings = rows.reverse();      // API gives newest first
  render();
}

function upsert(reading) {
  const i = readings.findIndex((r) => r.id === reading.id);
  if (i >= 0) readings[i] = reading;
  else readings.push(reading);
  readings.sort((a, b) => a.id - b.id);
}

function inRange() {
  if (!rangeSecs) return readings;
  const from = Date.now() - rangeSecs * 1000;
  return readings.filter((r) => toDate(r) >= from);
}

// ---------- WebSocket ----------
let retry = 1000;
function connect() {
  const base = API ? new URL(API) : window.location;
  const proto = base.protocol === "https:" ? "wss:" : "ws:";
  const ws = new WebSocket(`${proto}//${base.host}/ws`);

  ws.onopen = () => {
    setConn("live", "Live");
    retry = 1000;
    loadReadings();               // catch up on anything missed while disconnected
  };
  ws.onmessage = (event) => {
    const msg = JSON.parse(event.data);
    if (msg.type === "reading:new" || msg.type === "reading:updated") {
      upsert(msg.data);
      render(msg.type === "reading:new" ? msg.data.id : null);
    } else if (msg.type === "reading:deleted") {
      readings = readings.filter((r) => r.id !== msg.id);
      render();
    }
  };
  ws.onclose = () => {
    setConn("down", "Reconnecting");
    setTimeout(connect, retry);
    retry = Math.min(retry * 2, 10000);
  };
}

function setConn(state, text) {
  $("conn").className = `conn conn-${state}`;
  $("conn-text").textContent = text;
}

// ---------- rendering ----------
function render(newId = null) {
  renderNow();
  renderCharts();
  renderFeed();
  renderTable(newId);
  renderDevice();
}

function setBadge(el, kind, text) {
  el.className = `badge ${kind}`;
  el.textContent = text;
}

function renderNow() {
  const last = readings[readings.length - 1];
  $("t-temp-limit").textContent = `${TEMP_LIMIT} °C`;
  $("t-sound-limit").textContent = SOUND_LIMIT;
  $("level-limit").style.left = `${SOUND_LIMIT}%`;
  placeDialLimit();
  if (!last) return;

  // temperature dial
  const t = last.temperature;
  const frac = Math.min(Math.max((t - DIAL_MIN) / (DIAL_MAX - DIAL_MIN), 0), 1);
  const dial = $("dial-value");
  dial.style.strokeDasharray = `${(frac * 75).toFixed(2)} 100`;
  dial.classList.toggle("hot", t > TEMP_LIMIT);
  $("t-temp").textContent = t.toFixed(1);
  const hour = readings.filter((r) => toDate(r) >= Date.now() - 3600 * 1000);
  const temps = (hour.length ? hour : [last]).map((r) => r.temperature);
  $("t-temp-range").textContent = `${Math.min(...temps).toFixed(1)} to ${Math.max(...temps).toFixed(1)} this hour`;
  if (t > TEMP_LIMIT) setBadge($("s-temp"), "bad", "Too hot");
  else setBadge($("s-temp"), "good", "Comfortable");

  // sound
  $("t-sound").textContent = Math.round(last.sound);
  $("level-fill").style.width = `${Math.min(last.sound, 100)}%`;
  $("level-fill").classList.toggle("loud", last.sound > SOUND_LIMIT);
  const loudest = hour.length ? Math.max(...hour.map((r) => r.sound)) : last.sound;
  $("t-sound-max").textContent = Math.round(loudest);
  if (last.sound > SOUND_LIMIT) setBadge($("s-sound"), "warn", "Loud");
  else setBadge($("s-sound"), "good", "Quiet");

  // motion
  $("t-motion").textContent = last.motion ? "Someone is here" : "No movement";
  if (last.motion) setBadge($("s-motion"), "motion", "Active");
  else setBadge($("s-motion"), "", "Still");
  const lastMove = [...readings].reverse().find((r) => r.motion);
  $("t-motion-last").textContent = lastMove ? `Last movement ${ago(toDate(lastMove))}` : "No movement recorded yet";
  const recent = readings.slice(-30);
  $("motion-dots").innerHTML =
    Array.from({ length: 30 - recent.length }, () => "<span></span>").join("") +
    recent.map((r) => `<span class="${r.motion ? "on" : ""}" title="${hhmmss(toDate(r))}: ${r.motion ? "movement" : "no movement"}"></span>`).join("");
}

function placeDialLimit() {
  // the arc runs 270° clockwise; the marker is drawn at the arc's end (270°), so turn it back
  const frac = (TEMP_LIMIT - DIAL_MIN) / (DIAL_MAX - DIAL_MIN);
  $("dial-limit").setAttribute("transform", `rotate(${frac * 270 - 270} 100 100)`);
}

function renderDevice() {
  const last = readings[readings.length - 1];
  const dot = $("device-dot");
  if (!last) { dot.className = "device-dot"; $("device-text").textContent = "No data yet"; return; }
  const secs = (Date.now() - toDate(last)) / 1000;
  const online = secs < STALE_AFTER;
  dot.className = `device-dot ${online ? "on" : "off"}`;
  $("device-text").textContent = online ? "Sending every 10 s" : `Last seen ${ago(toDate(last))}`;
  $("stale").hidden = online;
  if (!online) {
    $("stale-text").textContent =
      `No new readings since ${hhmm(toDate(last))}. Check that the Pico is powered and on the same Wi-Fi as this computer.`;
  }
}

// ---------- activity feed ----------
const ICONS = {
  motion: '<svg viewBox="0 0 24 24"><circle cx="13" cy="4" r="2"/><path d="M10.5 8.5 7 10v4h2v-2.7l1.6-.6-1.8 8.3H11l1.3-5.2 2 2V21h2v-6l-2.2-2.2.7-3.3A6 6 0 0 0 19 12v-2a4 4 0 0 1-3.4-2l-1-1.6a2 2 0 0 0-2.4-.8z"/></svg>',
  sound: '<svg viewBox="0 0 24 24"><path d="M3 10v4h4l5 4V6L7 10z"/><path d="M15.5 8.5a5 5 0 0 1 0 7M18 6a8.5 8.5 0 0 1 0 12" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
  hot: '<svg viewBox="0 0 24 24"><path d="M14 14.8V5a2 2 0 0 0-4 0v9.8a4 4 0 1 0 4 0zM11 8h2v7.5a2.5 2.5 0 1 1-2 0z"/></svg>',
  ok: '<svg viewBox="0 0 24 24"><path d="M9.5 16.2 5.3 12l-1.4 1.4 5.6 5.6L20.1 8.4 18.7 7z"/></svg>',
  off: '<svg viewBox="0 0 24 24"><path d="M12 6a10 10 0 0 0-8.5 4.7L5 12a8 8 0 0 1 14 0l1.5-1.3A10 10 0 0 0 12 6zm0 4a6 6 0 0 0-5 2.7l1.5 1.3a4 4 0 0 1 7 0l1.5-1.3A6 6 0 0 0 12 10zm0 4a2 2 0 1 0 0 4 2 2 0 0 0 0-4z"/></svg>',
};

function buildEvents() {
  const events = [];
  let prev = null;
  for (const r of readings) {
    const d = toDate(r);
    if (prev) {
      const gap = (d - toDate(prev)) / 1000;
      if (gap > GAP) {
        events.push({ kind: "off", title: "Pico came back online", detail: `No data for ${Math.round(gap / 60)} min before this`, date: d });
      }
    }
    if (r.motion && (!prev || !prev.motion)) events.push({ kind: "motion", title: "Movement started", detail: "PIR sensor triggered", date: d });
    if (r.sound > SOUND_LIMIT && (!prev || prev.sound <= SOUND_LIMIT)) events.push({ kind: "sound", title: "Loud sound", detail: `Level ${Math.round(r.sound)}, limit ${SOUND_LIMIT}`, date: d });
    if (r.temperature > TEMP_LIMIT && (!prev || prev.temperature <= TEMP_LIMIT)) events.push({ kind: "hot", title: "Too hot", detail: `${r.temperature.toFixed(1)} °C, limit ${TEMP_LIMIT} °C`, date: d });
    if (prev && r.temperature <= TEMP_LIMIT && prev.temperature > TEMP_LIMIT) events.push({ kind: "ok", title: "Temperature back to normal", detail: `${r.temperature.toFixed(1)} °C`, date: d });
    prev = r;
  }
  return events.reverse();
}

function renderFeed() {
  const events = buildEvents().slice(0, 8);
  if (!events.length) {
    $("feed").innerHTML = '<li class="empty">Nothing has happened yet. Movement, loud sounds and heat alerts will show up here.</li>';
    return;
  }
  $("feed").innerHTML = events.map((e) => `
    <li>
      <span class="ico ${e.kind}">${ICONS[e.kind]}</span>
      <span class="what">${e.title}<span>${e.detail}</span></span>
      <time datetime="${e.date.toISOString()}" title="${e.date.toLocaleString()}">${ago(e.date)}</time>
    </li>`).join("");
}

// ---------- charts ----------
const INK = "#1c2333", INK2 = "#5a6376", MUTED = "#8a92a3", LINE = "#e7ebf1", LINE2 = "#d5dbe4";
const COLORS = { temp: "#2a78d6", sound: "#eb6834", motion: "#6250d6" };
const FONT = '"Albert Sans", system-ui, -apple-system, "Segoe UI", sans-serif';
Chart.defaults.font.family = FONT;

function baseOptions() {
  return {
    responsive: true,
    maintainAspectRatio: false,
    animation: false,
    interaction: { mode: "index", intersect: false },
    plugins: {
      legend: { display: false },  // one series per chart: the panel title names it
      tooltip: {
        backgroundColor: "#ffffff",
        titleColor: INK,
        bodyColor: INK2,
        borderColor: LINE2,
        borderWidth: 1,
        padding: 10,
        displayColors: false,
        titleFont: { weight: "600" },
      },
    },
    scales: {
      x: {
        grid: { display: false },
        border: { color: LINE2 },
        ticks: { color: MUTED, maxTicksLimit: 6, maxRotation: 0, autoSkip: true, autoSkipPadding: 24 },
      },
      y: {
        grid: { color: LINE },
        border: { display: false },
        ticks: { color: MUTED, maxTicksLimit: 5 },
      },
    },
  };
}

// vertical hairline under the mouse, so the hovered point is easy to read
const crosshair = {
  id: "crosshair",
  afterDatasetsDraw(chart) {
    const active = chart.tooltip?.getActiveElements?.();
    if (!active || !active.length) return;
    const x = active[0].element.x;
    const { top, bottom } = chart.chartArea;
    const ctx = chart.ctx;
    ctx.save();
    ctx.strokeStyle = LINE2;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x, top);
    ctx.lineTo(x, bottom);
    ctx.stroke();
    ctx.restore();
  },
};

function softFill(color) {
  return (ctx) => {
    const area = ctx.chart.chartArea;
    if (!area) return "transparent";
    const g = ctx.chart.ctx.createLinearGradient(0, area.top, 0, area.bottom);
    g.addColorStop(0, color + "22");
    g.addColorStop(1, color + "00");
    return g;
  };
}

function lineDataset(color) {
  return {
    data: [],
    borderColor: color,
    backgroundColor: softFill(color),
    fill: true,
    borderWidth: 2,
    pointRadius: 0,
    pointHoverRadius: 5,
    pointHoverBorderWidth: 2,
    pointHoverBorderColor: "#ffffff",
    pointHoverBackgroundColor: color,
    tension: 0.3,
  };
}

function buildCharts() {
  const tempOpts = baseOptions();
  tempOpts.plugins.tooltip.callbacks = { label: (c) => `${c.parsed.y.toFixed(1)} °C` };
  charts.temp = new Chart($("c-temp"), {
    type: "line",
    data: { labels: [], datasets: [lineDataset(COLORS.temp)] },
    options: tempOpts,
    plugins: [crosshair],
  });

  const soundOpts = baseOptions();
  soundOpts.scales.y.min = 0;
  soundOpts.scales.y.max = 100;
  soundOpts.plugins.tooltip.filter = (item) => item.datasetIndex === 0;
  soundOpts.plugins.tooltip.callbacks = { label: (c) => `Level ${Math.round(c.parsed.y)}` };
  charts.sound = new Chart($("c-sound"), {
    type: "line",
    data: {
      labels: [],
      datasets: [
        lineDataset(COLORS.sound),
        { data: [], borderColor: INK2, borderWidth: 1, borderDash: [5, 4], pointRadius: 0, pointHoverRadius: 0, fill: false },
      ],
    },
    options: soundOpts,
    plugins: [crosshair],
  });

  const motionOpts = baseOptions();
  motionOpts.scales.y.display = false;
  motionOpts.scales.y.min = 0;
  motionOpts.scales.y.max = 1;
  motionOpts.plugins.tooltip.callbacks = { label: (c) => (c.parsed.y ? "Movement" : "No movement") };
  charts.motion = new Chart($("c-motion"), {
    type: "bar",
    data: { labels: [], datasets: [{ data: [], backgroundColor: COLORS.motion, borderRadius: 3, barPercentage: 0.9, categoryPercentage: 1 }] },
    options: motionOpts,
  });
}

function renderCharts() {
  const shown = inRange();
  // short ranges: 13:05:20, longer: 13:05, more than one day: 16 Nov 13:05
  const spanHours = shown.length ? (toDate(shown[shown.length - 1]) - toDate(shown[0])) / 3600000 : 0;
  const label = (d) =>
    spanHours > 20 ? `${d.toLocaleDateString([], { day: "numeric", month: "short" })} ${hhmm(d)}`
    : spanHours > 1 ? hhmm(d) : hhmmss(d);
  const labels = shown.map((r) => label(toDate(r)));

  charts.temp.data.labels = labels;
  charts.temp.data.datasets[0].data = shown.map((r) => r.temperature);
  charts.temp.update("none");

  charts.sound.data.labels = labels;
  charts.sound.data.datasets[0].data = shown.map((r) => r.sound);
  charts.sound.data.datasets[1].data = shown.map(() => SOUND_LIMIT);
  charts.sound.update("none");

  charts.motion.data.labels = labels;
  charts.motion.data.datasets[0].data = shown.map((r) => r.motion);
  charts.motion.update("none");
}

// ---------- table ----------
function renderTable(newId) {
  $("t-count").textContent = readings.length ? `${readings.length} saved` : "";
  const latest = readings.slice(-12).reverse();
  if (!latest.length) {
    $("rows").innerHTML = '<tr><td colspan="4" class="empty">No readings yet. Start the Pico, or send one with POST /api/readings.</td></tr>';
    return;
  }
  $("rows").innerHTML = latest.map((r) => `
    <tr class="${r.id === newId ? "flash" : ""}" title="Reading #${r.id}, ${escapeHtml(r.room)}">
      <td>${hhmmss(toDate(r))}</td>
      <td class="num">${r.temperature.toFixed(1)} °C</td>
      <td class="num">${Math.round(r.sound)}</td>
      <td class="${r.motion ? "yes" : "no"}">${r.motion ? "Yes" : "No"}</td>
    </tr>`).join("");
}

function escapeHtml(text) {
  const div = document.createElement("div");
  div.textContent = text;
  return div.innerHTML;
}

// ---------- header ----------
function renderClock() {
  const now = new Date();
  const h = now.getHours();
  $("greet").textContent = h < 5 ? "Good night" : h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening";
  $("clock").textContent = now.toLocaleDateString([], { weekday: "long", day: "numeric", month: "long" }) + ", " + hhmm(now);
}

// ---------- controls ----------
const urlRange = new URLSearchParams(location.search).get("range");
if (urlRange) {
  rangeSecs = urlRange === "all" ? 0 : Number(urlRange) || 3600;
  document.querySelectorAll(".range button").forEach((b) =>
    b.setAttribute("aria-pressed", Number(b.dataset.range) === rangeSecs));
}

document.querySelectorAll(".range button").forEach((btn) => {
  btn.addEventListener("click", () => {
    rangeSecs = Number(btn.dataset.range);
    document.querySelectorAll(".range button").forEach((b) => b.setAttribute("aria-pressed", b === btn));
    renderCharts();
  });
});

// highlight the section you're looking at in the sidebar
const navLinks = [...document.querySelectorAll(".nav a")];
const sections = navLinks.map((a) => document.querySelector(a.getAttribute("href")));
const spy = new IntersectionObserver((entries) => {
  entries.forEach((e) => {
    if (e.isIntersecting) {
      const i = sections.indexOf(e.target);
      navLinks.forEach((a, j) => a.classList.toggle("active", i === j));
    }
  });
}, { rootMargin: "-40% 0px -55% 0px" });
sections.forEach((s) => s && spy.observe(s));

setInterval(() => { renderClock(); renderNow(); renderDevice(); renderFeed(); }, 15000);

renderClock();
buildCharts();
// redraw the charts once the web font has loaded, so their labels use it too
document.fonts?.ready.then(() => Object.values(charts).forEach((c) => c.update("none")));
loadReadings().catch(() => setConn("down", "Backend offline"));
connect();
