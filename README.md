# Smart Room Monitor — Raspberry Pi Pico W

A room monitoring system built on a Raspberry Pi Pico W, designed to watch over a baby's or elderly person's room. It tracks temperature, sound, and movement, reacts automatically with a night light and alert buzzer, sends live notifications to a caregiver's Discord when attention is needed, and shows everything live on a web dashboard.

## What it does

The Pico W keeps an eye on room temperature, sound level, and motion using real sensors. If the room gets uncomfortable or something happens — crying, or the person getting up — it switches on the right output through a relay and sends a Discord alert straight to the caregiver. A browser-based dashboard shows live readings and lets the caregiver check the room status at a glance.

## Hardware used

| Component | Role |
|---|---|
| Raspberry Pi Pico W | Main controller |
| Onboard temperature sensor | Reads real room temperature |
| PIR motion sensor | Detects movement in the room |
| Sound sensor module (e.g. KY-038) | Detects crying/noise level |
| Relay 1 | Controls a night light |
| Relay 2 | Controls a caregiver alert buzzer |

**Note:** make sure the PIR and sound sensor modules are 3.3V compatible, since the Pico's GPIO pins run at 3.3V (many cheaper modules are made for 5V/Arduino boards).

## Sensors (3)

- **Temperature sensor** – real reading, tracks room comfort level
- **PIR motion sensor** – detects movement (getting out of bed), outputs HIGH when motion is detected
- **Sound sensor module** – detects crying/noise level, via analog (raw sound level) or digital (loud/not loud) output

## Outputs (2)

- **Relay 1 — Night Light**: turns on when the room temperature goes outside a comfortable range, as a gentle visual indicator
- **Relay 2 — Caregiver Alert Buzzer**: turns on when high sound is detected or motion is detected, alerting a nearby caregiver immediately

## Automation rules

1. **Temperature outside comfortable range (too hot or too cold) → Night Light ON + Discord alert sent.** Turns back off once temperature returns to a normal range.
2. **High sound detected (crying) OR motion detected (PIR triggered) → Caregiver Alert Buzzer ON + Discord alert sent.**

## User interaction

Two ways to interact with the system:

- **Physical:** the PIR and sound sensors react instantly to real events in the room — no manual input needed to trigger the automation during a demo.
- **Web dashboard:** a browser-based dashboard shows live temperature, sound level, and motion readings, along with the current state of the night light and buzzer. The caregiver can check the room's status remotely without needing to be physically present.

## Dashboard

A simple web dashboard displays live data from the Pico W:

- Current temperature, sound level, and motion status
- Night light and buzzer status (on/off)
- Alert history / last triggered event

**How it works:** the Pico W exposes its readings as a small JSON endpoint (e.g. `GET /status`), and the dashboard page fetches this every 1–2 seconds to stay up to date. The dashboard itself is a standalone HTML/CSS/JS page that can be built and tested with sample data first, then connected to the real Pico once both sides are working.

## Notifications

When a threshold is crossed, the Pico W sends an HTTP POST request to a Discord webhook so a caregiver gets notified instantly, even from another room. Example alert:

```
Room Alert
Motion detected — check on the room!
Temperature: 19.5°C
Time: 22:14
```

## Network communication

The Pico W connects to Wi-Fi and communicates with Discord using webhooks over HTTP, and serves live sensor data to the dashboard over the same network — no extra server or app required.

## Anti-spam handling

To avoid flooding the caregiver's Discord with repeat pings, alerts are only sent once per event. A new alert only fires again after the condition resets (e.g. sound/motion stops) and is triggered again, or after a cooldown period (e.g. 5 minutes).

## Project structure (planned)

```
smart-room-monitor-pico/
├── main.py              # Entry point, runs on boot
├── wifi_setup.py         # Wi-Fi connection handling
├── sensors.py            # Temperature, PIR, and sound sensor reading functions
├── outputs.py            # Relay control functions
├── discord_alert.py      # Webhook alert logic + anti-spam handling
├── web_server.py         # Serves live sensor data (/status endpoint) to the dashboard
├── dashboard/
│   ├── index.html         # Dashboard page
│   ├── style.css          # Dashboard styling
│   └── script.js          # Fetches /status and updates the page live
└── README.md
```

## Status

- [x] Hardware selected and mapped to project requirements
- [x] Automation logic planned
- [x] Dashboard added to the plan
- [x] Real PIR and sound sensors chosen (replacing simulated potentiometer inputs)
- [ ] Buy PIR motion sensor and sound sensor module
- [ ] Wiring
- [ ] MicroPython code
- [ ] Discord webhook integration
- [ ] Web dashboard (frontend)
- [ ] Full system test

## Tools

- **Language:** MicroPython
- **IDE:** VS Code with the MicroPico extension
- **Notifications:** Discord Webhooks
- **Dashboard:** HTML, CSS, JavaScript (polling-based live updates)
