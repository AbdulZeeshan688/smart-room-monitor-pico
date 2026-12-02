// Smart Room dashboard
// 1) loads the saved readings with GET /api/readings
// 2) opens a WebSocket to /ws and adds every new reading the moment the Pico POSTs it

// Backend address. Empty = the same server that serves this page (local use).
// When the frontend is hosted elsewhere (e.g. Netlify), set window.SMARTROOM_API before this script.
const API = window.SMARTROOM_API || "";
const TEMP_LIMIT = 30;   // same limits as main.py on the Pico
const SOUND_LIMIT = 60;
const STALE_AFTER = 60;  // seconds without data before showing a warning

let readings = [];       // all readings, oldest first
let rangeSecs = 3600;    // time range shown in the charts (?range=900 / 3600 / 21600 / all in the URL)
let charts = {};

const $ = (id) => document.getElementById(id);

// ---------- time helpers ----------
// SQLite stores UTC as "YYYY-MM-DD HH:MM:SS"
const toDate = (r) => new Date(r.created_at.replace(" ", "T") + "Z");
const hhmmss = (d) => d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
const hhmm = (d) => d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

// ---------- data ----------
async function loadReadings() {
  const res = await fetch(`${API}/api/readings?limit=1000`);
  const rows = await res.json();
  readings = rows.reverse();          // API gives newest first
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
    loadReadings();                   // catch up on anything missed while disconnected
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
    setConn("down", "Reconnecting…");
    setTimeout(connect, retry);
    retry = Math.min(retry * 2, 10000);
  };
}

function setConn(state, text) {
  $("conn").className = `pill pill-${state}`;
  $("conn-text").textContent = text;
}

// ---------- rendering ----------
function render(newId = null) {
  renderTiles();
  renderCharts();
  renderTable(newId);
  checkStale();
}

function setStatus(el, kind, text) {
  el.className = `status ${kind}`;
  el.textContent = text;
}

function renderTiles() {
  const last = readings[readings.length - 1];
  const shown = inRange();
  $("t-count").textContent = readings.length;
  $("t-sound-limit").textContent = SOUND_LIMIT;
  $("m-limit").style.left = `${SOUND_LIMIT}%`;
  if (!last) return;

  $("last-time").textContent = hhmmss(toDate(last));
  $("t-room").textContent = last.room;

  // temperature
  $("t-temp").textContent = last.temperature.toFixed(1);
  const temps = shown.map((r) => r.temperature);
  $("t-temp-range").textContent = temps.length
    ? `min ${Math.min(...temps).toFixed(1)} · max ${Math.max(...temps).toFixed(1)}` : "";
  if (last.temperature > TEMP_LIMIT) setStatus($("s-temp"), "critical", `Too hot (> ${TEMP_LIMIT} °C)`);
  else setStatus($("s-temp"), "good", "Normal");

  // sound
  $("t-sound").textContent = Math.round(last.sound);
  $("m-sound").style.width = `${Math.min(last.sound, 100)}%`;
  if (last.sound > SOUND_LIMIT) setStatus($("s-sound"), "serious", "Loud");
  else setStatus($("s-sound"), "good", "OK");

  // motion
  $("t-motion").textContent = last.motion ? "Detected" : "Clear";
  if (last.motion) setStatus($("s-motion"), "motion", "Someone is moving");
  else setStatus($("s-motion"), "", "No motion");
  const hourAgo = Date.now() - 3600 * 1000;
  const events = readings.filter((r) => r.motion && toDate(r) >= hourAgo).length;
  $("t-motion-count").textContent = `${events} in the last hour`;
}

function css(name) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

function baseOptions(yTitle) {
  return {
    responsive: true,
    maintainAspectRatio: false,
    animation: false,
    interaction: { mode: "index", intersect: false },
    plugins: {
      legend: { display: false },     // one series per chart: the card title names it
      tooltip: {
        backgroundColor: css("--surface"),
        titleColor: css("--ink"),
        bodyColor: css("--ink-2"),
        borderColor: css("--axis"),
        borderWidth: 1,
        padding: 10,
        displayColors: false,
      },
    },
    scales: {
      x: {
        grid: { display: false },
        border: { color: css("--axis") },
        ticks: { color: css("--muted"), maxTicksLimit: 6, maxRotation: 0, autoSkip: true, autoSkipPadding: 24 },
      },
      y: {
        title: { display: !!yTitle, text: yTitle, color: css("--muted") },
        grid: { color: css("--grid") },
        border: { display: false },
        ticks: { color: css("--muted"), maxTicksLimit: 5 },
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
    ctx.strokeStyle = css("--axis");
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x, top);
    ctx.lineTo(x, bottom);
    ctx.stroke();
    ctx.restore();
  },
};

function lineDataset(color, data) {
  return {
    data,
    borderColor: color,
    backgroundColor: color,
    borderWidth: 2,
    pointRadius: 0,
    pointHoverRadius: 5,
    pointHoverBorderWidth: 2,
    pointHoverBorderColor: css("--surface"),
    tension: 0.25,
  };
}

function buildCharts() {
  Object.values(charts).forEach((c) => c.destroy());

  const tempOpts = baseOptions("°C");
  tempOpts.plugins.tooltip.callbacks = { label: (c) => `Temperature ${c.parsed.y.toFixed(1)} °C` };
  charts.temp = new Chart($("c-temp"), {
    type: "line",
    data: { labels: [], datasets: [lineDataset(css("--temp"), [])] },
    options: tempOpts,
    plugins: [crosshair],
  });

  const soundOpts = baseOptions("");
  soundOpts.scales.y.min = 0;
  soundOpts.scales.y.max = 100;
  soundOpts.plugins.tooltip.callbacks = {
    label: (c) => (c.datasetIndex === 0 ? `Sound ${Math.round(c.parsed.y)}` : null),
  };
  soundOpts.plugins.tooltip.filter = (item) => item.datasetIndex === 0;
  charts.sound = new Chart($("c-sound"), {
    type: "line",
    data: {
      labels: [],
      datasets: [
        lineDataset(css("--sound"), []),
        { data: [], borderColor: css("--ink-2"), borderWidth: 1, borderDash: [5, 4], pointRadius: 0, pointHoverRadius: 0 },
      ],
    },
    options: soundOpts,
    plugins: [crosshair],
  });

  const motionOpts = baseOptions("");
  motionOpts.scales.y.display = false;
  motionOpts.scales.y.min = 0;
  motionOpts.scales.y.max = 1;
  motionOpts.plugins.tooltip.callbacks = { label: (c) => (c.parsed.y ? "Motion detected" : "No motion") };
  charts.motion = new Chart($("c-motion"), {
    type: "bar",
    data: { labels: [], datasets: [{ data: [], backgroundColor: css("--motion"), borderRadius: 4, barPercentage: 0.9, categoryPercentage: 1 }] },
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

function renderTable(newId) {
  const latest = readings.slice(-20).reverse();
  if (!latest.length) {
    $("rows").innerHTML = '<tr><td colspan="6" class="empty">No readings yet. Start the Pico or POST one in Postman.</td></tr>';
    return;
  }
  $("rows").innerHTML = latest.map((r) => `
    <tr class="${r.id === newId ? "flash" : ""}">
      <td>${r.id}</td>
      <td>${hhmmss(toDate(r))}</td>
      <td class="num">${r.temperature.toFixed(1)}</td>
      <td class="num">${Math.round(r.sound)}</td>
      <td><span class="tag ${r.motion ? "on" : ""}">${r.motion ? "Yes" : "No"}</span></td>
      <td>${escapeHtml(r.room)}</td>
    </tr>`).join("");
}

function escapeHtml(text) {
  const div = document.createElement("div");
  div.textContent = text;
  return div.innerHTML;
}

function checkStale() {
  const last = readings[readings.length - 1];
  if (!last) { $("stale").hidden = true; return; }
  const secs = (Date.now() - toDate(last)) / 1000;
  $("stale").hidden = secs < STALE_AFTER;
  if (secs >= STALE_AFTER) {
    const mins = Math.round(secs / 60);
    $("stale-text").textContent =
      `No new data for ${mins < 1 ? "a minute" : mins + " min"}. Is the Pico on and connected to the same Wi-Fi?`;
  }
}

// ---------- controls ----------
const urlRange = new URLSearchParams(location.search).get("range");
if (urlRange) {
  rangeSecs = urlRange === "all" ? 0 : Number(urlRange) || 3600;
  document.querySelectorAll(".filters button").forEach((b) =>
    b.setAttribute("aria-pressed", Number(b.dataset.range) === rangeSecs));
}

document.querySelectorAll(".filters button").forEach((btn) => {
  btn.addEventListener("click", () => {
    rangeSecs = Number(btn.dataset.range);
    document.querySelectorAll(".filters button").forEach((b) => b.setAttribute("aria-pressed", b === btn));
    render();
  });
});

// redraw the charts with the right colours when the Mac switches light/dark mode
window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => {
  buildCharts();
  renderCharts();
});

setInterval(() => { checkStale(); renderTiles(); }, 10000);

buildCharts();
loadReadings().catch(() => setConn("down", "Backend offline"));
connect();
