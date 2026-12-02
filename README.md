# Smart Room Monitor

Raspberry Pi Pico W, MicroPython, Node.js, Express, SQLite and WebSocket.

This project monitors a room with a Raspberry Pi Pico W. The Pico reads the temperature, motion and sound level, shows them on a small TFT screen and sends alerts to Discord. Every 10 seconds it posts the readings to my own Node.js backend, which stores them in SQLite and sends them over a WebSocket to a dashboard that updates live in the browser.

Demo video: coming soon
<!-- Replace the line above with:  Demo video: [Watch the demo](https://YOUR-VIDEO-LINK) -->

![Smart Room dashboard](docs/dashboard-light.png)

## Features

Pico W:
- Temperature from the Pico's built-in sensor (average of 10 readings)
- Motion from a PIR sensor
- Sound level from an analog microphone module, scaled to 0-100
- TFT screen with the current values, alarm state and Wi-Fi status
- Discord alerts when it is too hot, too loud or when motion is detected, with a cooldown between alerts
- Data also sent to ThingSpeak every 30 seconds
- A small web page on the Pico where the limits can be changed

Backend:
- REST API with GET, POST, PUT, PATCH and DELETE
- SQLite database, the table is created when the server starts
- Input validation, wrong data returns 400 with an error message
- Parameterised SQL queries to prevent SQL injection
- WebSocket that sends every new or changed reading to the dashboard

Dashboard:
- Current temperature, sound level, motion and number of readings
- Charts for temperature and sound, and a motion timeline
- Time range filter (15 min, 1 hour, 6 hours, all)
- Table with the latest readings
- Warning when the Pico has stopped sending data
- Light and dark mode, also works on a phone

Dark mode:

![Dashboard in dark mode](docs/dashboard-dark.png)

## How it works

```mermaid
flowchart LR
    subgraph HW["Pico W (MicroPython)"]
        S1["PIR motion, GP20"] --> P["main.py"]
        S2["Sound sensor, GP26"] --> P
        S3["Temperature, ADC 4"] --> P
        P --> TFT["TFT screen"]
    end

    P -- "POST /api/readings every 10 s" --> API

    subgraph BE["Backend (Node.js + Express)"]
        API["server.js"] -- "INSERT" --> DB[("SQLite")]
        API -- "broadcast" --> WS["WebSocket /ws"]
    end

    WS -- "new reading" --> FE["Dashboard"]
    FE -- "GET /api/readings" --> API

    P -- "alerts" --> DC["Discord"]
    P -- "every 30 s" --> TS["ThingSpeak"]
```

1. The Pico reads the sensors several times per second and remembers the loudest sound and any motion.
2. Every 2 seconds it updates the screen and checks the limits. If a limit is crossed it sends a Discord message.
3. Every 10 seconds it sends the reading as JSON to `POST /api/readings`.
4. The backend checks the data and saves it in SQLite.
5. The backend replies with 201 and sends the new reading to all open dashboards over the WebSocket.
6. The dashboard updates without reloading the page.

## Tech stack

| Part | Language | Libraries / tools | Runs on |
|---|---|---|---|
| Hardware | MicroPython | machine, network, urequests | Raspberry Pi Pico W |
| Backend | JavaScript (Node.js 24) | Express 4, ws | Laptop, port 3000 |
| Database | SQL | SQLite (node:sqlite, built into Node) | Laptop |
| Frontend | HTML, CSS, JavaScript | Chart.js | Browser |
| Testing | | Postman | Laptop |
| Cloud | | Discord webhook, ThingSpeak | Internet |

## Hardware and wiring

The Pico W sits on a Joy-IT RB-P-XPLR explorer board.

| Part | Pico pin | Notes |
|---|---|---|
| PIR motion sensor (Mini PIR) | GP20 (signal), 5V, GND | 1 when there is motion, 0 otherwise |
| Sound sensor | GP26 (ADC 0), 3V3, GND | Use 3.3 V, the analog pins can't take 5 V |
| Temperature | internal, ADC 4 | Built into the RP2040 |
| TFT screen (ST7735, 128x160) | BL GP2, DC GP3, RES GP6, CS GP17, SCK GP18, MOSI GP19 | The TFT switch on the board must be ON |
| Onboard LED | "LED" | On when Wi-Fi is connected |

## Project structure

```
.
├── main.py                 Pico program: sensors, screen, alerts, sending data
├── st7735.py               Driver for the TFT screen
├── secrets.example.py      Template for secrets.py
├── backend/
│   ├── server.js           Express API, WebSocket, serves the dashboard
│   ├── db.js               SQLite connection and table
│   ├── package.json
│   ├── public/             Dashboard (index.html, styles.css, app.js)
│   └── Smart Room Backend/ Postman collection
├── docs/                   Screenshots
└── HOW-TO-START.md         Start-up steps and troubleshooting
```

## Getting started

You need:
- Raspberry Pi Pico W with MicroPython (I used 1.24)
- Node.js 22.13 or newer (I used 24), because it includes node:sqlite
- Python 3 with mpremote: `python3 -m pip install --user mpremote`
- A 2.4 GHz Wi-Fi network that both the laptop and the Pico are on. A phone hotspot works.

### 1. Start the backend and dashboard

```bash
cd backend
npm install
npm run dev
```

The dashboard is at http://localhost:3000

### 2. Set up the Pico

```bash
cp secrets.example.py secrets.py
```

Fill in secrets.py:

```python
SSID = "your-wifi"
PASSWORD = "your-password"
THINGSPEAK_KEY = "your-thingspeak-write-key"
DISCORD_WEBHOOK = "https://discord.com/api/webhooks/..."
BACKEND_URL = "http://YOUR_LAPTOP_IP:3000/api/readings"
```

On a Mac you can find the laptop's IP with `ipconfig getifaddr en0`.

### 3. Upload to the Pico

```bash
python3 -m mpremote cp main.py :main.py + cp st7735.py :st7735.py + cp secrets.py :secrets.py
python3 -m mpremote reset
```

After this the Pico starts the program by itself when it gets power. To see its output:

```bash
python3 -m mpremote run main.py
```

More details are in [HOW-TO-START.md](HOW-TO-START.md).

## REST API

Base URL: `http://localhost:3000`

| Method | Endpoint | What it does | Status |
|---|---|---|---|
| GET | /api/health | Check that the server is running | 200 |
| GET | /api/readings?limit=100 | All readings, newest first | 200 |
| GET | /api/readings/:id | One reading | 200 / 404 |
| POST | /api/readings | Add a reading | 201 |
| PUT | /api/readings/:id | Replace a reading | 200 |
| PATCH | /api/readings/:id | Change some fields of a reading | 200 |
| DELETE | /api/readings/:id | Delete a reading | 204 |

Example:

```bash
curl -X POST http://localhost:3000/api/readings \
  -H "Content-Type: application/json" \
  -d '{"temperature": 22.4, "sound": 14, "motion": 1, "room": "living room"}'
```

Response:

```json
{"id": 716, "temperature": 22.4, "sound": 14, "motion": 1, "room": "living room", "created_at": "2026-12-02 10:30:00"}
```

temperature and sound have to be numbers, motion has to be 0 or 1, room is optional. If something is wrong the API returns 400:

```json
{"errors": ["temperature must be a number", "sound is required", "motion must be 0 or 1"]}
```

## Database

The data is stored in `backend/smartroom.db`. The table is created when the server starts:

```sql
CREATE TABLE IF NOT EXISTS readings (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  temperature REAL    NOT NULL,
  sound       REAL    NOT NULL,
  motion      INTEGER NOT NULL,
  room        TEXT    NOT NULL DEFAULT 'living room',
  created_at  TEXT    NOT NULL DEFAULT (datetime('now'))
);
```

`created_at` is saved in UTC.

## WebSocket

The dashboard connects to `ws://localhost:3000/ws`. After every change the backend sends one of these messages:

| Message | Sent after |
|---|---|
| `{"type": "reading:new", "data": {...}}` | POST |
| `{"type": "reading:updated", "data": {...}}` | PUT or PATCH |
| `{"type": "reading:deleted", "id": 5}` | DELETE |

I used a WebSocket so the dashboard doesn't have to keep asking the server for new data. The connection stays open and the server sends each reading as soon as it is saved. If the connection drops, the dashboard reconnects and loads the readings again.

## Testing

The Postman collection in `backend/Smart Room Backend/` has 9 requests with 18 tests:

| # | Request | Expected |
|---|---|---|
| 1 | GET health | 200 |
| 2 | POST new reading | 201, saves the id for the next requests |
| 3 | GET all readings | 200, a list |
| 4 | GET one reading | 200 |
| 5 | PUT reading | 200, all fields replaced |
| 6 | PATCH temperature | 200, other fields unchanged |
| 7 | DELETE reading | 204 |
| 8 | GET deleted reading | 404 |
| 9 | POST bad data | 400 |

Start the backend, open the collection in Postman and run it.

## Security

- All SQL queries use `?` placeholders, so input is treated as data and not as SQL:
  ```js
  db.prepare("INSERT INTO readings (temperature, sound, motion, room) VALUES (?, ?, ?, ?)")
    .run(temperature, sound, motion, room);
  ```
- POST, PUT and PATCH requests are validated.
- secrets.py and the database file are in .gitignore. secrets.example.py shows which values are needed.
- Room names are escaped before they are shown in the dashboard.

## MicroPython and C++

I wrote the Pico code in MicroPython first because it is quick to test: there is no compile step, I could try out the sensors line by line in the REPL, and Wi-Fi and HTTP requests only need a few lines.

The next step is to rewrite the Pico code in C++ with the Pico SDK, which is faster and uses less memory. The backend and dashboard don't need to change for that, the C++ version just has to send the same JSON to `POST /api/readings`.

## Limitations

- The backend runs on my laptop, so the Pico has to be on the same Wi-Fi.
- There is no authentication on the API yet, and the Pico sends to the backend over HTTP, not HTTPS.
- The temperature sensor is inside the chip, so it reads a bit higher than the room. `TEMP_OFFSET` in main.py can correct this.
- The sound value is a relative level from 0 to 100, not decibels.

## Next steps

- Rewrite the Pico code in C++
- Host the backend online (for example Azure) and the dashboard on Netlify
- Add an API key for the Pico and use HTTPS
- Use the DHT11 on the board for room temperature and humidity

## Author

Abdul Zeeshan Mirza ([AbdulZeeshan688](https://github.com/AbdulZeeshan688))
