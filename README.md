# Smart Room Monitor

**Raspberry Pi Pico W · MicroPython · Node.js · Express · SQLite · WebSocket**

A full IoT pipeline. A Raspberry Pi Pico W reads **real temperature, motion and sound**, shows them on a TFT screen and sends alerts to Discord. Every 10 seconds it posts the readings to my own **Node.js + Express backend**, which saves them in **SQLite** and pushes them over a **WebSocket** to a live dashboard.

> 🎥 **Demo video:** _coming soon (link will be added here)_
<!-- Replace the line above with:  > 🎥 **Demo video:** [Watch the full demo](https://YOUR-VIDEO-LINK) -->

![Smart Room dashboard](docs/dashboard-light.png)

---

## Contents
- [Features](#features)
- [How it works](#how-it-works)
- [Tech stack](#tech-stack)
- [Hardware and wiring](#hardware-and-wiring)
- [Project structure](#project-structure)
- [Getting started](#getting-started)
- [REST API](#rest-api)
- [Database](#database)
- [Real-time updates (WebSocket)](#real-time-updates-websocket)
- [Testing with Postman](#testing-with-postman)
- [Security](#security)
- [Why MicroPython (and C++ next)](#why-micropython-and-c-next)
- [Known limitations](#known-limitations)
- [Roadmap](#roadmap)

---

## Features

**Hardware (Pico W)**
- 🌡️ **Temperature** from the Pico's built-in sensor (average of 10 readings)
- 🚶 **Motion** from a PIR sensor
- 🔊 **Sound level** from an analog microphone module (0–100)
- 🖥️ **TFT colour screen** with live values, alarm state and Wi-Fi status
- 🚨 **Automatic alerts** to **Discord** when it is too hot, too loud, or motion is detected, with cooldowns so the channel is not spammed
- ☁️ Cloud copy of the data on **ThingSpeak**
- 🌐 Small built-in web page on the Pico for changing the limits

**Backend (Node.js)**
- REST API with **GET, POST, PUT, PATCH and DELETE**
- **SQLite** database, created automatically on start
- **Input validation**: wrong data gets `400` with a clear message
- **Parameterised SQL** against SQL injection
- **WebSocket** that pushes every change to the dashboard instantly

**Frontend (dashboard)**
- Live cards for temperature, sound, motion and reading count
- Charts for temperature, sound (with alarm limit) and a motion timeline, with hover tooltips
- Time range filter (15 min / 1 h / 6 h / all)
- Latest readings table, where new rows flash in
- Warning when the Pico stops sending
- Light and dark mode, works on phones

<details>
<summary>Dark mode screenshot</summary>

![Dashboard in dark mode](docs/dashboard-dark.png)
</details>

---

## How it works

```mermaid
flowchart LR
    subgraph HW["Hardware: Pico W (MicroPython)"]
        S1["PIR motion · GP20"] --> P["main.py"]
        S2["Sound sensor · GP26"] --> P
        S3["Temperature · ADC 4"] --> P
        P --> TFT["TFT screen"]
    end

    P -- "HTTP POST /api/readings<br/>JSON every 10 s" --> API

    subgraph BE["Backend: Node.js + Express"]
        API["server.js<br/>validation + routes"] -- "INSERT (?)" --> DB[("SQLite<br/>smartroom.db")]
        API -- "broadcast" --> WS["WebSocket /ws"]
    end

    WS -- "reading:new (instant push)" --> FE["Dashboard<br/>(Chrome)"]
    FE -- "GET /api/readings<br/>(history on load)" --> API
    PM["Postman"] -- "tests" --> API

    P -- "HTTPS alerts" --> DC["Discord"]
    P -- "HTTPS every 30 s" --> TS["ThingSpeak"]
```

**The life of one reading (about 10 seconds):**

1. The Pico reads the sensors many times per second and keeps the loudest sound and any motion.
2. Every 2 s it updates the TFT screen and checks the limits. On an alarm it sends a Discord message.
3. Every 10 s it sends `POST /api/readings` with JSON to the backend.
4. Express validates the data and saves it in SQLite with a parameterised `INSERT`.
5. The backend answers `201 Created` and **broadcasts** the reading over the WebSocket.
6. Every open dashboard updates its cards, charts and table **instantly**, with no refresh.

---

## Tech stack

| Layer | Language | Tools | Runs on |
|---|---|---|---|
| Hardware | **MicroPython** | `machine` (Pin, ADC, SPI), `network`, `urequests` | Raspberry Pi Pico W |
| Backend | **JavaScript** (Node.js 24) | **Express 4**, **ws** (WebSocket) | Laptop, port 3000 |
| Database | **SQL** | **SQLite** via Node's built-in `node:sqlite` | Laptop (one file) |
| Frontend | **HTML, CSS, JavaScript** | **Chart.js**, WebSocket API | Browser |
| Testing | JavaScript test scripts | **Postman** | Laptop |
| Cloud | — | **Discord** webhook, **ThingSpeak** | Internet |

---

## Hardware and wiring

Built on a **Joy-IT RB-P-XPLR** explorer board with a Raspberry Pi Pico W.

| Part | Pico pin | Notes |
|---|---|---|
| PIR motion sensor (Mini PIR) | **GP20** (signal), 5V, GND | Output is 1 on motion, 0 otherwise |
| Sound sensor | **GP26** (analog, ADC 0), **3V3**, GND | Use 3.3 V, since the Pico's analog pins only handle 3.3 V |
| Temperature | internal (ADC 4) | Built into the RP2040 chip |
| TFT screen (ST7735, 128×160) | BL GP2, DC GP3, RES GP6, CS GP17, SCK GP18, MOSI GP19 | Board's **TFT switch must be ON** |
| Onboard LED | `"LED"` | On = Wi-Fi connected |

---

## Project structure

```
.
├── main.py                 # Pico: sensors, decisions, screen, Discord, ThingSpeak, POST to backend
├── st7735.py               # Pico: TFT screen driver
├── secrets.example.py      # Template for secrets.py (Wi-Fi, keys, backend URL)
├── backend/
│   ├── server.js           # Express REST API + WebSocket + serves the dashboard
│   ├── db.js               # SQLite connection + CREATE TABLE
│   ├── package.json        # Dependencies and npm scripts
│   ├── public/             # Frontend dashboard
│   │   ├── index.html
│   │   ├── styles.css
│   │   └── app.js
│   └── Smart Room Backend/ # Postman collection (9 requests, 18 tests)
├── docs/                   # Screenshots for this README
├── HOW-TO-START.md         # Step-by-step start-up and troubleshooting guide
└── .gitignore              # Keeps secrets.py, the database and node_modules out of Git
```

---

## Getting started

### Requirements
- Raspberry Pi Pico W with **MicroPython** (tested on 1.24)
- **Node.js 22.13+** (tested on 24), which includes `node:sqlite`
- Python 3 with `mpremote` (`python3 -m pip install --user mpremote`)
- A **2.4 GHz** Wi-Fi network shared by the laptop and the Pico (a phone hotspot works)

### 1. Backend and dashboard
```bash
cd backend
npm install
npm run dev          # or: npm start
```
Open **http://localhost:3000** for the dashboard.

### 2. Configure the Pico
```bash
cp secrets.example.py secrets.py
```
Fill in `secrets.py`:
```python
SSID = "your-wifi"
PASSWORD = "your-password"
THINGSPEAK_KEY = "your-thingspeak-write-key"
DISCORD_WEBHOOK = "https://discord.com/api/webhooks/..."
BACKEND_URL = "http://YOUR_LAPTOP_IP:3000/api/readings"
```
Find your laptop's IP on macOS with `ipconfig getifaddr en0`.

### 3. Upload to the Pico
```bash
python3 -m mpremote cp main.py :main.py + cp st7735.py :st7735.py + cp secrets.py :secrets.py
python3 -m mpremote reset
```
The Pico now starts by itself whenever it gets power. To watch its output:
```bash
python3 -m mpremote run main.py
```

See **[HOW-TO-START.md](HOW-TO-START.md)** for the full checklist and troubleshooting.

---

## REST API

Base URL: `http://localhost:3000`

| Method | Endpoint | Description | Success |
|---|---|---|---|
| `GET` | `/api/health` | Server check | `200` |
| `GET` | `/api/readings?limit=100` | All readings, newest first | `200` |
| `GET` | `/api/readings/:id` | One reading | `200` / `404` |
| `POST` | `/api/readings` | Add a reading | `201` |
| `PUT` | `/api/readings/:id` | Replace a whole reading | `200` |
| `PATCH` | `/api/readings/:id` | Change some fields | `200` |
| `DELETE` | `/api/readings/:id` | Delete a reading | `204` |

**Example: POST a reading**
```bash
curl -X POST http://localhost:3000/api/readings \
  -H "Content-Type: application/json" \
  -d '{"temperature": 22.4, "sound": 14, "motion": 1, "room": "living room"}'
```
```json
{"id": 716, "temperature": 22.4, "sound": 14, "motion": 1, "room": "living room", "created_at": "2026-12-02 10:30:00"}
```

**Validation:** `temperature` and `sound` must be numbers, `motion` must be `0` or `1`, and `room` is optional text. Wrong data gets:
```json
{"errors": ["temperature must be a number", "sound is required", "motion must be 0 or 1"]}
```

---

## Database

**SQLite**, stored in `backend/smartroom.db`. The table is created automatically when the server starts:

```sql
CREATE TABLE IF NOT EXISTS readings (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  temperature REAL    NOT NULL,
  sound       REAL    NOT NULL,
  motion      INTEGER NOT NULL,
  room        TEXT    NOT NULL DEFAULT 'living room',
  created_at  TEXT    NOT NULL DEFAULT (datetime('now'))   -- UTC
);
```

---

## Real-time updates (WebSocket)

The dashboard connects to **`ws://localhost:3000/ws`**. The backend sends a message after every change:

| Message | When |
|---|---|
| `{"type": "reading:new", "data": {...}}` | After a POST |
| `{"type": "reading:updated", "data": {...}}` | After a PUT or PATCH |
| `{"type": "reading:deleted", "id": 5}` | After a DELETE |

**Why a WebSocket?** With normal HTTP the browser would have to keep asking for new data. A WebSocket stays open, so the **server pushes** each reading the moment it arrives. If the connection drops, the dashboard reconnects automatically and reloads the history to fill the gap.

---

## Testing with Postman

The collection in `backend/Smart Room Backend/` has **9 requests and 18 automatic tests**, covering every method plus error handling:

| # | Request | Expects |
|---|---|---|
| 1 | GET health | `200`, status ok |
| 2 | POST new reading | `201`, saves the new id |
| 3 | GET all readings | `200`, a list |
| 4 | GET one reading | `200`, right id |
| 5 | PUT replace reading | `200`, all fields replaced |
| 6 | PATCH temperature only | `200`, other fields kept |
| 7 | DELETE reading | `204` |
| 8 | GET deleted reading | `404` |
| 9 | POST bad data | `400` with errors |

Open the project folder in Postman (or import the collection), start the backend, then **Run collection**.

---

## Security

- **SQL injection:** every query uses **parameterised statements** (`?` placeholders), so user input is always treated as data, never as SQL:
  ```js
  db.prepare("INSERT INTO readings (temperature, sound, motion, room) VALUES (?, ?, ?, ?)")
    .run(temperature, sound, motion, room);
  ```
- **Input validation** on every write request.
- **Secrets stay out of Git:** `secrets.py` (Wi-Fi, ThingSpeak key, Discord webhook) and the database are in `.gitignore`. Use `secrets.example.py` as the template.
- **XSS:** room names are escaped before they are shown in the dashboard table.

---

## Why MicroPython (and C++ next)

The hardware was **prototyped in MicroPython**:
- No compile step, so changes run within seconds.
- The interactive REPL made it easy to test each sensor and find the right pins.
- Wi-Fi, HTTPS and JSON take only a few lines with `network` and `urequests`.

The next step is a **C++ version** with the Raspberry Pi Pico SDK, for faster, more memory-efficient code with precise timing. The backend and dashboard stay the same: the C++ firmware only needs to send the same JSON to `POST /api/readings`.

---

## Known limitations

- The backend runs **locally**, so the Pico and the laptop must be on the same Wi-Fi.
- The API has **no authentication** yet, and the Pico → backend link uses HTTP, not HTTPS.
- The temperature comes from the **chip's own sensor**, which reads slightly above room temperature (`TEMP_OFFSET` in `main.py` corrects it).
- Sound is a **relative level (0–100)**, not calibrated decibels.

## Roadmap
- [ ] Rewrite the Pico firmware in **C++** (Pico SDK)
- [ ] Host the backend publicly (e.g. **Azure**) and the dashboard on **Netlify**
- [ ] Add an **API key** for the Pico and HTTPS
- [ ] Use the board's **DHT11** for room temperature and humidity
- [ ] Settings and alert history in the dashboard

---

## Author

**Abdul Zeeshan Mirza** · [GitHub @AbdulZeeshan688](https://github.com/AbdulZeeshan688)
