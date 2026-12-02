# Smart Room Monitor - Raspberry Pi Pico W (MicroPython)
# Sensors : motion (PIR), sound (Grove sound sensor), temperature (Pico built-in sensor)
# Outputs : red alarm LED, yellow motion-light LED (+ onboard LED = Wi-Fi status)
# Auto    : 1) motion          -> yellow LED on for a while (motion light)
#           2) loud sound      -> red LED flashes + Discord alert
#           3) too hot         -> red LED on + Discord alert
#           4) motion          -> Discord security alert (with a delay between alerts)
# UI      : web page on the Pico (http://<pico-ip>/) + serial output
# Cloud   : ThingSpeak (data) + Discord webhook (alerts)

import time, json, socket, random
import network, ntptime, urequests
from machine import Pin, ADC
import secrets

# ================= SETTINGS (change numbers here) =================
TEMP_LIMIT      = 30.0   # alert above this (C). Also changeable on the web page
TEMP_HYST       = 1.0    # must cool this far below the limit before it counts as normal again
TEMP_OFFSET     = 0.0    # the chip reads a few degrees high. Use e.g. -3 to correct it
REMIND_AFTER    = 1800   # still too hot? remind again after this many seconds
SOUND_LIMIT     = 60     # alert when sound level is above this (0-100). Also changeable on the web page
SOUND_COOLDOWN  = 60     # seconds between sound alerts (anti-spam)
ALARM_HOLD      = 10     # seconds the red LED stays on after a loud sound
MOTION_ALERT    = True   # send a Discord alert on motion
MOTION_COOLDOWN = 120    # seconds between motion alerts (anti-spam)
LIGHT_HOLD      = 10     # seconds the yellow LED stays on after the last motion
SEND_EVERY      = 30     # seconds between ThingSpeak updates (free limit is 15 s)
BACKEND_EVERY   = 10     # seconds between POSTs to our own Node.js backend
ROOM_NAME       = "living room"
READ_EVERY      = 2      # seconds between temperature readings / serial prints
SOUND_MODE      = "swing"  # "swing" = real sound sensor. "level" = a slider/pot stands in for loudness (simulator)

# Which parts are really connected? False = simulated values
USE_PIR   = True
USE_SOUND = True
USE_SCREEN = True        # TFT screen on the Joy-IT board (its switch must be ON)

# Pins (GP numbers). Change to match your wiring.
PIR_PIN, SOUND_PIN = 20, 26                  # PIR on GP20; sound sensor on GP26 (ADC pin)
ALARM_LED_PIN, LIGHT_LED_PIN = 14, 12
# ==================================================================

onboard = Pin("LED", Pin.OUT)
alarm_led = Pin(ALARM_LED_PIN, Pin.OUT)
light_led = Pin(LIGHT_LED_PIN, Pin.OUT)
chip_temp = ADC(4)                                   # built-in temperature sensor
sound_adc = ADC(SOUND_PIN) if USE_SOUND else None
pir = Pin(PIR_PIN, Pin.IN) if USE_PIR else None

tft = None
if USE_SCREEN:
    try:
        import st7735
        tft = st7735.TFT()
    except Exception as e:
        print("Screen failed:", e)

wlan = network.WLAN(network.STA_IF)
synced = False

S = {"temp": None, "sound": 0, "motion": 0, "hot": False, "alarm": False, "light_on": False,
     "temp_limit": TEMP_LIMIT, "sound_limit": SOUND_LIMIT, "time": "no time"}
t_last_temp_alert = None
t_last_sound_alert = None
t_last_motion_alert = None
t_alarm_on = None
t_last_motion = None
sound_peak = 0          # loudest sound since last serial print
send_peak = 0           # loudest sound since last ThingSpeak update
send_motion = 0         # motion seen since last ThingSpeak update
backend_peak = 0        # loudest sound since last backend POST
backend_motion = 0      # motion seen since last backend POST


def secs_since(t):
    return time.ticks_diff(time.ticks_ms(), t) // 1000


# ---------------- time (Finland) ----------------
def fi_offset(utc):
    # EET = UTC+2, EEST = UTC+3 from last Sunday of March to last Sunday of October (01:00 UTC)
    y, mo, d, h = time.localtime(utc)[:4]

    def weekday(yy, m, dd):                # 0 = Sunday
        tt = [0, 3, 2, 5, 0, 3, 5, 1, 4, 6, 2, 4]
        if m < 3:
            yy -= 1
        return (yy + yy // 4 - yy // 100 + yy // 400 + tt[m - 1] + dd) % 7

    start = (3, 31 - weekday(y, 3, 31), 1)
    end = (10, 31 - weekday(y, 10, 31), 1)
    return 3 * 3600 if start <= (mo, d, h) < end else 2 * 3600


def sync_time():
    global synced
    try:
        ntptime.settime()
        synced = True
    except Exception as e:
        print("NTP failed:", e)


def local_hhmm():
    if not synced:
        return "no time"
    utc = time.time()
    t = time.localtime(utc + fi_offset(utc))
    return "%02d:%02d" % (t[3], t[4])


# ---------------- Wi-Fi ----------------
def wifi_connect():
    wlan.active(True)
    if wlan.isconnected():
        return True
    wlan.connect(secrets.SSID, secrets.PASSWORD)
    for _ in range(20):
        if wlan.isconnected():
            print("Wi-Fi connected, IP:", wlan.ifconfig()[0])
            return True
        time.sleep(1)
    print("Wi-Fi failed")
    return False


# ---------------- sensors ----------------
def read_temp():
    total = 0
    for _ in range(10):
        total += chip_temp.read_u16()
    v = (total / 10) * 3.3 / 65535
    return 27 - (v - 0.706) / 0.001721 + TEMP_OFFSET


def read_sound():
    # Sound is a fast wiggle, so measure the swing (highest - lowest) over about 20 ms
    if sound_adc and SOUND_MODE == "level":
        return sound_adc.read_u16() * 100 / 65535
    if sound_adc:
        lo = hi = sound_adc.read_u16()
        for _ in range(40):
            v = sound_adc.read_u16()
            if v < lo:
                lo = v
            if v > hi:
                hi = v
            time.sleep_us(500)
        return (hi - lo) * 100 / 65535
    return 60 if random.randint(0, 80) == 0 else random.randint(0, 15)   # simulated


def read_motion():
    if pir:
        return pir.value()
    return 1 if random.randint(0, 60) == 0 else 0   # simulated


# ---------------- outputs ----------------
def update_alarm_led():
    alarm_led.value(1 if (S["hot"] or S["alarm"]) else 0)


def flash_alarm(n=3):
    for _ in range(n):
        alarm_led.value(1)
        time.sleep_ms(120)
        alarm_led.value(0)
        time.sleep_ms(120)
    update_alarm_led()


def draw_screen():
    if not tft:
        return
    c = st7735
    tft.fill(c.BLACK)
    tft.fill_rect(0, 0, 128, 14, c.BLUE)
    tft.text("Smart Room", 2, 3, c.WHITE)
    if synced:
        tft.text(S["time"], 88, 3, c.WHITE)

    tft.text("Temperature", 2, 20, c.GREY)
    tft.big_text("%.1f C" % S["temp"], 2, 32, c.RED if S["hot"] else c.GREEN)
    tft.text("limit %.1f" % S["temp_limit"], 2, 52, c.GREY)

    tft.text("Sound", 2, 68, c.GREY)
    tft.big_text("%.0f" % S["sound"], 2, 80, c.RED if S["alarm"] else c.CYAN)
    if S["alarm"]:
        tft.text("ALARM", 70, 84, c.RED)

    tft.text("Motion", 2, 104, c.GREY)
    tft.text("YES" if S["motion"] else "no", 60, 104, c.ORANGE if S["motion"] else c.WHITE)
    tft.text("Light", 2, 116, c.GREY)
    tft.text("ON" if S["light_on"] else "off", 60, 116, c.YELLOW if S["light_on"] else c.WHITE)

    if wlan.isconnected():
        tft.text("WiFi OK", 2, 136, c.GREEN)
        tft.text(wlan.ifconfig()[0], 2, 148, c.WHITE)
    else:
        tft.text("WiFi offline", 2, 136, c.RED)
    tft.show()


# ---------------- cloud ----------------
def discord(title, text, color):
    if not wlan.isconnected():
        print("Discord skipped (offline):", title)
        return
    try:
        body = {"embeds": [{"title": title, "description": text, "color": color}]}
        r = urequests.post(secrets.DISCORD_WEBHOOK,
                           data=json.dumps(body).encode("utf-8"),
                           headers={"Content-Type": "application/json"})
        print("Discord status:", r.status_code)
        r.close()
    except Exception as e:
        print("Discord failed:", e)


def thingspeak():
    global send_peak, send_motion
    try:
        url = "https://api.thingspeak.com/update?api_key=%s&field1=%.1f&field2=%.0f&field3=%d" % (
            secrets.THINGSPEAK_KEY, S["temp"], send_peak, send_motion)
        r = urequests.get(url)
        print("ThingSpeak entry:", r.text, "(0 = failed)")
        r.close()
    except Exception as e:
        print("ThingSpeak failed:", e)
    send_peak = 0
    send_motion = 0


def backend():
    # POST one reading to our own Node.js backend (saved in its SQLite database)
    global backend_peak, backend_motion
    url = getattr(secrets, "BACKEND_URL", None)
    if url:
        try:
            body = {"temperature": round(S["temp"], 1), "sound": round(backend_peak),
                    "motion": backend_motion, "room": ROOM_NAME}
            r = urequests.post(url, data=json.dumps(body).encode("utf-8"),
                               headers={"Content-Type": "application/json"}, timeout=3)
            print("Backend status:", r.status_code)
            r.close()
        except Exception as e:
            print("Backend failed:", e)
    backend_peak = 0
    backend_motion = 0


# ---------------- automation ----------------
def check_temperature():
    global t_last_temp_alert
    limit = S["temp_limit"]
    if not S["hot"] and S["temp"] > limit:
        S["hot"] = True                      # status changed: normal -> hot
        update_alarm_led()
        t_last_temp_alert = time.ticks_ms()
        discord("Smart Home Alert",
                "Temperature threshold exceeded!\n\nCurrent Temperature: %.1f C\nThreshold: %.1f C\n\nTime: %s"
                % (S["temp"], limit, local_hhmm()), 15158332)
    elif S["hot"] and S["temp"] < limit - TEMP_HYST:
        S["hot"] = False                     # status changed: hot -> normal
        update_alarm_led()
        discord("Smart Home Update",
                "Temperature is back to normal.\n\nCurrent Temperature: %.1f C\nThreshold: %.1f C\n\nTime: %s"
                % (S["temp"], limit, local_hhmm()), 3066993)
    elif S["hot"] and secs_since(t_last_temp_alert) >= REMIND_AFTER:
        t_last_temp_alert = time.ticks_ms()  # still hot: one reminder after a long delay
        discord("Smart Home Reminder",
                "Still above the limit.\n\nCurrent Temperature: %.1f C\nThreshold: %.1f C\n\nTime: %s"
                % (S["temp"], limit, local_hhmm()), 15158332)


def check_sound():
    global t_last_sound_alert, t_alarm_on
    if S["sound"] > S["sound_limit"]:
        t_alarm_on = time.ticks_ms()
        S["alarm"] = True
        update_alarm_led()
        # only alert if the last alert was long enough ago
        if t_last_sound_alert is None or secs_since(t_last_sound_alert) >= SOUND_COOLDOWN:
            t_last_sound_alert = time.ticks_ms()
            flash_alarm()
            discord("Smart Home Alert",
                    "Loud sound detected!\n\nCurrent Sound Level: %.0f\nThreshold: %.0f\n\nTime: %s"
                    % (S["sound"], S["sound_limit"], local_hhmm()), 15158332)
    elif S["alarm"] and secs_since(t_alarm_on) >= ALARM_HOLD:
        S["alarm"] = False
        update_alarm_led()


def check_motion():
    global t_last_motion, t_last_motion_alert
    if S["motion"]:
        t_last_motion = time.ticks_ms()
        S["light_on"] = True                 # motion light
        if MOTION_ALERT and (t_last_motion_alert is None or secs_since(t_last_motion_alert) >= MOTION_COOLDOWN):
            t_last_motion_alert = time.ticks_ms()
            discord("Smart Home Security Alert",
                    "Motion detected!\n\nTemperature: %.1f C\n\nTime: %s"
                    % (S["temp"], local_hhmm()), 15105570)
    elif S["light_on"] and secs_since(t_last_motion) >= LIGHT_HOLD:
        S["light_on"] = False
    light_led.value(1 if S["light_on"] else 0)


# ---------------- web page (user interface) ----------------
def make_page():
    return ("<html><head><meta charset='utf-8'><meta http-equiv='refresh' content='5'>"
            "<meta name='viewport' content='width=device-width,initial-scale=1'>"
            "<title>Smart Room Monitor</title></head><body style='font-family:sans-serif;margin:20px'>"
            "<h2>Smart Room Monitor</h2>"
            "<p>Temperature: <b>%.1f C</b> (limit %.1f) - %s</p>"
            "<p>Sound: <b>%.0f</b> (limit %.0f) - alarm: %s</p>"
            "<p>Motion: %s | Motion light: %s</p>"
            "<p>Time: %s</p>"
            "<form action='/set'>Temp limit: <input name='temp' value='%.1f' size='4'> "
            "Sound limit: <input name='sound' value='%.0f' size='4'> "
            "<button>Save</button></form>"
            "</body></html>") % (S["temp"], S["temp_limit"], "TOO HOT" if S["hot"] else "OK",
                                 S["sound"], S["sound_limit"], "ON" if S["alarm"] else "off",
                                 "yes" if S["motion"] else "no", "on" if S["light_on"] else "off",
                                 S["time"], S["temp_limit"], S["sound_limit"])


def start_server():
    s = socket.socket()
    s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    s.bind(("0.0.0.0", 80))
    s.listen(2)
    s.settimeout(0.2)
    return s


def serve(srv):
    try:
        cl, _ = srv.accept()
    except OSError:
        return                                # nobody connected
    try:
        cl.settimeout(2)
        req = cl.recv(1024).decode()
        parts = req.split("\r\n")[0].split(" ")
        path = parts[1] if len(parts) > 1 else "/"
        if path.startswith("/set?"):
            for item in path[5:].split("&"):
                try:
                    key, val = item.split("=")
                    if key == "temp":
                        S["temp_limit"] = float(val)
                    elif key == "sound":
                        S["sound_limit"] = float(val)
                except ValueError:
                    pass
            print("New limits: temp", S["temp_limit"], "sound", S["sound_limit"])
        if path.startswith("/data"):
            body, ctype = json.dumps(S), "application/json"
        else:
            body, ctype = make_page(), "text/html"
        data = body.encode("utf-8")
        cl.send(("HTTP/1.0 200 OK\r\nContent-Type: %s\r\nContent-Length: %d\r\n\r\n" % (ctype, len(data))).encode())
        cl.send(data)
    except Exception as e:
        print("Web error:", e)
    finally:
        cl.close()


# ---------------- main ----------------
def main():
    global sound_peak, send_peak, send_motion, backend_peak, backend_motion
    if tft:
        tft.fill(st7735.BLACK)
        tft.text("Smart Room", 24, 60, st7735.WHITE)
        tft.text("Connecting WiFi...", 0, 80, st7735.YELLOW)
        tft.show()
    online = wifi_connect()
    if online:
        sync_time()
        print("Open in browser: http://%s/" % wlan.ifconfig()[0])
    srv = start_server() if online else None
    onboard.value(1 if online else 0)

    t_read = time.ticks_add(time.ticks_ms(), -READ_EVERY * 1000)
    t_send = time.ticks_ms()
    t_backend = time.ticks_ms()
    t_wifi = time.ticks_ms()
    S["temp"] = read_temp()

    while True:
        S["motion"] = read_motion()
        S["sound"] = read_sound()
        if S["sound"] > sound_peak:
            sound_peak = S["sound"]
        if S["sound"] > send_peak:
            send_peak = S["sound"]
        if S["sound"] > backend_peak:
            backend_peak = S["sound"]
        if S["motion"]:
            send_motion = 1
            backend_motion = 1

        if time.ticks_diff(time.ticks_ms(), t_read) >= READ_EVERY * 1000:
            t_read = time.ticks_ms()
            S["temp"] = read_temp()
            S["time"] = local_hhmm()
            print("%s | temp %.1f | sound %.0f | motion %d" % (
                S["time"], S["temp"], sound_peak, S["motion"]))
            sound_peak = 0
            check_temperature()
            draw_screen()

        check_sound()
        check_motion()

        if online and time.ticks_diff(time.ticks_ms(), t_send) >= SEND_EVERY * 1000:
            t_send = time.ticks_ms()
            thingspeak()

        if online and time.ticks_diff(time.ticks_ms(), t_backend) >= BACKEND_EVERY * 1000:
            t_backend = time.ticks_ms()
            backend()

        if online:
            serve(srv)
        else:
            time.sleep_ms(200)

        # reconnect if Wi-Fi dropped, or if we never got online
        if time.ticks_diff(time.ticks_ms(), t_wifi) >= 30000:
            t_wifi = time.ticks_ms()
            if not wlan.isconnected():
                online = False
                onboard.value(0)
                if wifi_connect():
                    online = True
                    onboard.value(1)
                    if srv is None:
                        srv = start_server()
                    if not synced:
                        sync_time()


main()
