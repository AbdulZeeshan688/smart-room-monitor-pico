// Database: one SQLite file (smartroom.db) with a table for sensor readings
const { DatabaseSync } = require("node:sqlite");
const path = require("path");

const db = new DatabaseSync(process.env.DB_FILE || path.join(__dirname, "smartroom.db"));

db.exec(`
  CREATE TABLE IF NOT EXISTS readings (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    temperature REAL    NOT NULL,
    sound       REAL    NOT NULL,
    motion      INTEGER NOT NULL,
    room        TEXT    NOT NULL DEFAULT 'living room',
    created_at  TEXT    NOT NULL DEFAULT (datetime('now'))
  )
`);

module.exports = db;
