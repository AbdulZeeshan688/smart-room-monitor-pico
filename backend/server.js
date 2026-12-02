// Smart Room backend - Node.js + Express + SQLite + WebSocket
// Stores sensor readings from the Pico, lets you read, add, change and delete them,
// and pushes every change live to the dashboard over a WebSocket.
const http = require("http");
const path = require("path");
const express = require("express");
const { WebSocketServer } = require("ws");
const db = require("./db");

const app = express();
app.use(express.json());

// Dashboard (frontend) files + the chart library
app.use(express.static(path.join(__dirname, "public")));
app.use("/vendor", express.static(path.join(__dirname, "node_modules/chart.js/dist")));

// WebSocket: dashboards connect to ws://<server>/ws and receive live messages
const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: "/ws" });

function broadcast(message) {
  const text = JSON.stringify(message);
  for (const client of wss.clients) {
    if (client.readyState === client.OPEN) client.send(text);
  }
}

wss.on("connection", (socket) => {
  socket.send(JSON.stringify({ type: "hello", clients: wss.clients.size }));
});

const FIELDS = ["temperature", "sound", "motion", "room"];

// Checks the values in a request. "partial" = PATCH, where not every field is needed.
function validate(body, partial) {
  const errors = [];
  for (const f of ["temperature", "sound"]) {
    if (body[f] === undefined) {
      if (!partial) errors.push(`${f} is required`);
    } else if (typeof body[f] !== "number") {
      errors.push(`${f} must be a number`);
    }
  }
  if (body.motion === undefined) {
    if (!partial) errors.push("motion is required");
  } else if (body.motion !== 0 && body.motion !== 1) {
    errors.push("motion must be 0 or 1");
  }
  if (body.room !== undefined && typeof body.room !== "string") {
    errors.push("room must be text");
  }
  if (partial && !FIELDS.some((f) => body[f] !== undefined)) {
    errors.push(`send at least one of: ${FIELDS.join(", ")}`);
  }
  return errors;
}

function findReading(id) {
  return db.prepare("SELECT * FROM readings WHERE id = ?").get(id);
}

// GET - check the server is running
app.get("/api/health", (req, res) => {
  res.json({ status: "ok", time: new Date().toISOString() });
});

// GET - all readings (newest first). Optional: ?limit=10
app.get("/api/readings", (req, res) => {
  const limit = Math.min(parseInt(req.query.limit) || 100, 1000);
  const rows = db.prepare("SELECT * FROM readings ORDER BY id DESC LIMIT ?").all(limit);
  res.json(rows);
});

// GET - one reading
app.get("/api/readings/:id", (req, res) => {
  const row = findReading(req.params.id);
  if (!row) return res.status(404).json({ error: "reading not found" });
  res.json(row);
});

// POST - add a new reading (the Pico would call this)
app.post("/api/readings", (req, res) => {
  const errors = validate(req.body, false);
  if (errors.length) return res.status(400).json({ errors });
  const { temperature, sound, motion, room = "living room" } = req.body;
  const result = db
    .prepare("INSERT INTO readings (temperature, sound, motion, room) VALUES (?, ?, ?, ?)")
    .run(temperature, sound, motion, room);
  const reading = findReading(result.lastInsertRowid);
  broadcast({ type: "reading:new", data: reading });
  res.status(201).json(reading);
});

// PUT - replace a whole reading (all fields needed)
app.put("/api/readings/:id", (req, res) => {
  if (!findReading(req.params.id)) return res.status(404).json({ error: "reading not found" });
  const errors = validate(req.body, false);
  if (errors.length) return res.status(400).json({ errors });
  const { temperature, sound, motion, room = "living room" } = req.body;
  db.prepare("UPDATE readings SET temperature = ?, sound = ?, motion = ?, room = ? WHERE id = ?")
    .run(temperature, sound, motion, room, req.params.id);
  const reading = findReading(req.params.id);
  broadcast({ type: "reading:updated", data: reading });
  res.json(reading);
});

// PATCH - change only some fields
app.patch("/api/readings/:id", (req, res) => {
  const row = findReading(req.params.id);
  if (!row) return res.status(404).json({ error: "reading not found" });
  const errors = validate(req.body, true);
  if (errors.length) return res.status(400).json({ errors });
  const updated = { ...row };
  for (const f of FIELDS) if (req.body[f] !== undefined) updated[f] = req.body[f];
  db.prepare("UPDATE readings SET temperature = ?, sound = ?, motion = ?, room = ? WHERE id = ?")
    .run(updated.temperature, updated.sound, updated.motion, updated.room, req.params.id);
  const reading = findReading(req.params.id);
  broadcast({ type: "reading:updated", data: reading });
  res.json(reading);
});

// DELETE - remove a reading
app.delete("/api/readings/:id", (req, res) => {
  const result = db.prepare("DELETE FROM readings WHERE id = ?").run(req.params.id);
  if (result.changes === 0) return res.status(404).json({ error: "reading not found" });
  broadcast({ type: "reading:deleted", id: Number(req.params.id) });
  res.status(204).end();
});

// Unknown address
app.use((req, res) => res.status(404).json({ error: "endpoint not found" }));

const PORT = process.env.PORT || 3000;
server.listen(PORT, "0.0.0.0", () => {
  console.log(`Smart Room backend running on http://localhost:${PORT}`);
  console.log(`Dashboard: http://localhost:${PORT}/   WebSocket: ws://localhost:${PORT}/ws`);
});
