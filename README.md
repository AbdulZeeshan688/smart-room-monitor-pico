# smart-room-monitor-pico
# Smart Room Monitor — Raspberry Pi Pico W

A room monitoring system built on a Raspberry Pi Pico W, designed to watch over a baby's or elderly person's room. It tracks temperature, sound, and movement, reacts automatically with a night light and alert buzzer, and sends live notifications to a caregiver's Discord when attention is needed.

## What it does

The Pico W keeps an eye on room temperature and two simulated conditions (sound level and motion, using onboard potentiometers). If the room gets uncomfortable or something happens — crying, or the person getting up — it switches on the right output through a relay and sends a Discord alert straight to the caregiver.

## Hardware used

| Component | Role |
|---|---|
| Raspberry Pi Pico W | Main controller |
| Onboard temperature sensor | Reads real room temperature |
| Potentiometer 1 | Simulates sound level (crying/noise) |
| Potentiometer 2 | Simulates motion (getting out of bed) |
| Relay 1 | Controls a night light |
| Relay 2 | Controls a caregiver alert buzzer |

## Sensors (3)

- **Temperature sensor** – real reading, tracks room comfort level
- **Potentiometer 1** – simulated sound level (crying/noise)
- **Potentiometer 2** – simulated motion (getting out of bed)

## Outputs (2)

- **Relay 1 — Night Light**: turns on when the room temperature goes outside a comfortable range, as a gentle visual indicator
- **Relay 2 — Caregiver Alert Buzzer**: turns on when high sound is detected or motion is detected, alerting a nearby caregiver immediately

## Automation rules

1. **Temperature outside comfortable range (too hot or too cold) → Night Light ON + Discord alert sent.** Turns back off once temperature returns to a normal range.
2. **High sound level (simulated crying) OR motion detected (simulated getting out of bed) → Caregiver Alert Buzzer ON + Discord alert sent.**

## User interaction

The potentiometers double as manual controls — turning them during a demo simulates crying or movement events, letting the automation respond in real time. Live sensor readings are also printed for visibility while testing.

## Notifications

When a threshold is crossed, the Pico W sends an HTTP POST request to a Discord webhook so a caregiver gets notified instantly, even from another room. Example alert:

```
Room Alert
Motion detected — check on the room!
Temperature: 19.5°C
Time: 22:14
```

## Network communication

The Pico W connects to Wi-Fi and communicates with Discord using webhooks over HTTP — no extra server or app required.

## Anti-spam handling

To avoid flooding the caregiver's Discord with repeat pings, alerts are only sent once per event. A new alert only fires again after the condition resets (e.g. sound/motion stops) and is triggered again, or after a cooldown period (e.g. 5 minutes).

## Project structure (planned)

```
smart-room-monitor-pico/
├── main.py              # Entry point, runs on boot
├── wifi_setup.py         # Wi-Fi connection handling
├── sensors.py            # Temperature + potentiometer reading functions
├── outputs.py            # Relay control functions
├── discord_alert.py      # Webhook alert logic + anti-spam handling
└── README.md
```

## Status

- [x] Hardware selected and mapped to project requirements
- [x] Automation logic planned
- [ ] Wiring
- [ ] MicroPython code
- [ ] Discord webhook integration
- [ ] Full system test

## Tools

- **Language:** MicroPython
- **IDE:** VS Code with the MicroPico extension
- **Notifications:** Discord Webhooks

## Suggested repo name

`smart-room-monitor-pico`
