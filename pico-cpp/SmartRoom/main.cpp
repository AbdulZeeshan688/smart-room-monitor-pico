// Smart Room Monitor - Raspberry Pi Pico W (C++ version of main.py)
// Sensors : motion (PIR), sound (sound sensor), temperature (Pico built-in sensor)
// Outputs : red alarm LED, yellow motion-light LED (+ onboard LED = Wi-Fi status), TFT screen
// Auto    : 1) motion          -> yellow LED on for a while (motion light)
//           2) loud sound      -> red LED flashes + Discord alert
//           3) too hot         -> red LED on + Discord alert
//           4) motion          -> Discord security alert (with a delay between alerts)
// UI      : web page on the Pico (http://<pico-ip>/) + serial output
// Cloud   : ThingSpeak (data) + Discord webhook (alerts) + our Node.js backend (POST every 10 s)

#include <Arduino.h>
#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <HTTPClient.h>
#include <WebServer.h>
#include <time.h>
#include "St7735.h"
#include "secrets.h"

// ================= SETTINGS (change numbers here) =================
const float TEMP_LIMIT       = 30.0;  // alert above this (C). Also changeable on the web page
const float TEMP_HYST        = 1.0;   // must cool this far below the limit before it counts as normal again
const float TEMP_OFFSET      = 0.0;   // the chip reads a few degrees high. Use e.g. -3 to correct it
const unsigned REMIND_AFTER  = 1800;  // still too hot? remind again after this many seconds
const float SOUND_LIMIT      = 60;    // alert when sound level is above this (0-100)
const unsigned SOUND_COOLDOWN = 60;   // seconds between sound alerts (anti-spam)
const unsigned ALARM_HOLD    = 10;    // seconds the red LED stays on after a loud sound
const bool MOTION_ALERT      = true;  // send a Discord alert on motion
const unsigned MOTION_COOLDOWN = 120; // seconds between motion alerts (anti-spam)
const unsigned LIGHT_HOLD    = 10;    // seconds the yellow LED stays on after the last motion
const unsigned SEND_EVERY    = 30;    // seconds between ThingSpeak updates (free limit is 15 s)
const unsigned BACKEND_EVERY = 10;    // seconds between POSTs to our own Node.js backend
const char *ROOM_NAME        = "living room";
const unsigned READ_EVERY    = 2;     // seconds between temperature readings / serial prints

// Which parts are really connected? false = simulated values
const bool USE_PIR = true, USE_SOUND = true, USE_SCREEN = true;

// Pins (GP numbers)
const int PIR_PIN = 20, SOUND_PIN = 26;  // PIR on GP20; sound sensor on GP26 (ADC0)
const int ALARM_LED_PIN = 14, LIGHT_LED_PIN = 12;
// ==================================================================

// Everything the program knows right now (same as the S dictionary in Python)
struct State {
  float temp = 0, sound = 0;
  int motion = 0;
  bool hot = false, alarm = false, lightOn = false;
  float tempLimit = TEMP_LIMIT, soundLimit = SOUND_LIMIT;
  char time[12] = "no time";
} S;

Tft tft;
bool screenOk = false;
WebServer server(80);
bool online = false, synced = false;

// 0 = "never happened yet"
unsigned long tLastTempAlert = 0, tLastSoundAlert = 0, tLastMotionAlert = 0, tAlarmOn = 0, tLastMotion = 0;
float soundPeak = 0, sendPeak = 0, backendPeak = 0;  // loudest sound since last print / ThingSpeak / backend
int sendMotion = 0, backendMotion = 0;               // motion seen since last ThingSpeak / backend

unsigned long secsSince(unsigned long t) { return (millis() - t) / 1000; }

// ---------------- time (Finland) ----------------
void syncTime() {
  // EET = UTC+2, summer time (EEST) UTC+3 from last Sunday of March to last Sunday of October
  setenv("TZ", "EET-2EEST,M3.5.0/3,M10.5.0/4", 1);
  tzset();
  NTP.begin("pool.ntp.org", "time.google.com");
  synced = NTP.waitSet(10000) == 0;
  if (!synced) Serial.println("NTP failed");
}

void localHHMM(char *out, size_t n) {
  if (!synced) { snprintf(out, n, "no time"); return; }
  time_t now = time(nullptr);
  struct tm t;
  localtime_r(&now, &t);
  snprintf(out, n, "%02d:%02d", t.tm_hour, t.tm_min);
}

// ---------------- Wi-Fi ----------------
bool wifiConnect() {
  if (WiFi.status() == WL_CONNECTED) return true;
  WiFi.mode(WIFI_STA);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  for (int i = 0; i < 20; i++) {
    if (WiFi.status() == WL_CONNECTED) {
      Serial.print("Wi-Fi connected, IP: ");
      Serial.println(WiFi.localIP());
      return true;
    }
    delay(1000);
  }
  Serial.println("Wi-Fi failed");
  return false;
}

// ---------------- sensors ----------------
float readTemp() {
  float total = 0;
  for (int i = 0; i < 10; i++) total += analogReadTemp();  // 27 - (V - 0.706) / 0.001721
  return total / 10 + TEMP_OFFSET;
}

float readSound() {
  // Sound is a fast wiggle, so measure the swing (highest - lowest) over about 20 ms
  if (USE_SOUND) {
    int lo = analogRead(SOUND_PIN), hi = lo;
    for (int i = 0; i < 40; i++) {
      int v = analogRead(SOUND_PIN);
      if (v < lo) lo = v;
      if (v > hi) hi = v;
      delayMicroseconds(500);
    }
    return (hi - lo) * 100.0 / 4095;  // 12-bit ADC -> 0..100
  }
  return random(0, 81) == 0 ? 60 : random(0, 16);  // simulated
}

int readMotion() {
  if (USE_PIR) return digitalRead(PIR_PIN);
  return random(0, 61) == 0 ? 1 : 0;  // simulated
}

// ---------------- outputs ----------------
void updateAlarmLed() { digitalWrite(ALARM_LED_PIN, (S.hot || S.alarm) ? HIGH : LOW); }

void flashAlarm(int n = 3) {
  for (int i = 0; i < n; i++) {
    digitalWrite(ALARM_LED_PIN, HIGH); delay(120);
    digitalWrite(ALARM_LED_PIN, LOW);  delay(120);
  }
  updateAlarmLed();
}

void drawScreen() {
  if (!screenOk) return;
  char buf[32];
  tft.fillScreen(BLACK);
  tft.fillRect(0, 0, 128, 14, BLUE);
  tft.text("Smart Room", 2, 3, WHITE);
  if (synced) tft.text(S.time, 92, 3, WHITE);

  tft.text("Temperature", 2, 20, GREY);
  snprintf(buf, sizeof buf, "%.1f C", S.temp);
  tft.text(buf, 2, 32, S.hot ? RED : GREEN, 2);
  snprintf(buf, sizeof buf, "limit %.1f", S.tempLimit);
  tft.text(buf, 2, 52, GREY);

  tft.text("Sound", 2, 68, GREY);
  snprintf(buf, sizeof buf, "%.0f", S.sound);
  tft.text(buf, 2, 80, S.alarm ? RED : CYAN, 2);
  if (S.alarm) tft.text("ALARM", 70, 84, RED);

  tft.text("Motion", 2, 104, GREY);
  tft.text(S.motion ? "YES" : "no", 60, 104, S.motion ? ORANGE : WHITE);
  tft.text("Light", 2, 116, GREY);
  tft.text(S.lightOn ? "ON" : "off", 60, 116, S.lightOn ? YELLOW : WHITE);

  if (WiFi.status() == WL_CONNECTED) {
    tft.text("WiFi OK", 2, 136, GREEN);
    tft.text(WiFi.localIP().toString().c_str(), 2, 148, WHITE);
  } else {
    tft.text("WiFi offline", 2, 136, RED);
  }
  tft.show();
}

// ---------------- cloud ----------------
void discord(const char *title, const char *text, long color) {
  if (WiFi.status() != WL_CONNECTED) {
    Serial.printf("Discord skipped (offline): %s\n", title);
    return;
  }
  String body = String("{\"embeds\":[{\"title\":\"") + title + "\",\"description\":\"" + text +
                "\",\"color\":" + color + "}]}";
  WiFiClientSecure client;
  client.setInsecure();  // skip certificate check (same as urequests)
  HTTPClient http;
  http.begin(client, DISCORD_WEBHOOK);
  http.addHeader("Content-Type", "application/json");
  int code = http.POST(body);
  Serial.printf("Discord status: %d\n", code);
  http.end();
}

void thingspeak() {
  char url[200];
  snprintf(url, sizeof url, "https://api.thingspeak.com/update?api_key=%s&field1=%.1f&field2=%.0f&field3=%d",
           THINGSPEAK_KEY, S.temp, sendPeak, sendMotion);
  WiFiClientSecure client;
  client.setInsecure();
  HTTPClient http;
  http.begin(client, url);
  int code = http.GET();
  if (code > 0) Serial.printf("ThingSpeak entry: %s (0 = failed)\n", http.getString().c_str());
  else Serial.printf("ThingSpeak failed: %d\n", code);
  http.end();
  sendPeak = 0;
  sendMotion = 0;
}

void backend() {
  // POST one reading to our own Node.js backend (saved in its SQLite database)
  if (strlen(BACKEND_URL) > 0) {
    char body[160];
    snprintf(body, sizeof body, "{\"temperature\":%.1f,\"sound\":%ld,\"motion\":%d,\"room\":\"%s\"}",
             S.temp, lroundf(backendPeak), backendMotion, ROOM_NAME);
    WiFiClient client;
    HTTPClient http;
    http.setTimeout(3000);
    http.begin(client, BACKEND_URL);
    http.addHeader("Content-Type", "application/json");
    int code = http.POST(body);
    Serial.printf("Backend status: %d\n", code);
    http.end();
  }
  backendPeak = 0;
  backendMotion = 0;
}

// ---------------- automation ----------------
void checkTemperature() {
  char msg[200], t[12];
  localHHMM(t, sizeof t);
  float limit = S.tempLimit;
  if (!S.hot && S.temp > limit) {
    S.hot = true;  // status changed: normal -> hot
    updateAlarmLed();
    tLastTempAlert = millis();
    snprintf(msg, sizeof msg, "Temperature threshold exceeded!\\n\\nCurrent Temperature: %.1f C\\nThreshold: %.1f C\\n\\nTime: %s",
             S.temp, limit, t);
    discord("Smart Home Alert", msg, 15158332);
  } else if (S.hot && S.temp < limit - TEMP_HYST) {
    S.hot = false;  // status changed: hot -> normal
    updateAlarmLed();
    snprintf(msg, sizeof msg, "Temperature is back to normal.\\n\\nCurrent Temperature: %.1f C\\nThreshold: %.1f C\\n\\nTime: %s",
             S.temp, limit, t);
    discord("Smart Home Update", msg, 3066993);
  } else if (S.hot && secsSince(tLastTempAlert) >= REMIND_AFTER) {
    tLastTempAlert = millis();  // still hot: one reminder after a long delay
    snprintf(msg, sizeof msg, "Still above the limit.\\n\\nCurrent Temperature: %.1f C\\nThreshold: %.1f C\\n\\nTime: %s",
             S.temp, limit, t);
    discord("Smart Home Reminder", msg, 15158332);
  }
}

void checkSound() {
  if (S.sound > S.soundLimit) {
    tAlarmOn = millis();
    S.alarm = true;
    updateAlarmLed();
    // only alert if the last alert was long enough ago
    if (tLastSoundAlert == 0 || secsSince(tLastSoundAlert) >= SOUND_COOLDOWN) {
      tLastSoundAlert = millis();
      flashAlarm();
      char msg[200], t[12];
      localHHMM(t, sizeof t);
      snprintf(msg, sizeof msg, "Loud sound detected!\\n\\nCurrent Sound Level: %.0f\\nThreshold: %.0f\\n\\nTime: %s",
               S.sound, S.soundLimit, t);
      discord("Smart Home Alert", msg, 15158332);
    }
  } else if (S.alarm && secsSince(tAlarmOn) >= ALARM_HOLD) {
    S.alarm = false;
    updateAlarmLed();
  }
}

void checkMotion() {
  if (S.motion) {
    tLastMotion = millis();
    S.lightOn = true;  // motion light
    if (MOTION_ALERT && (tLastMotionAlert == 0 || secsSince(tLastMotionAlert) >= MOTION_COOLDOWN)) {
      tLastMotionAlert = millis();
      char msg[120], t[12];
      localHHMM(t, sizeof t);
      snprintf(msg, sizeof msg, "Motion detected!\\n\\nTemperature: %.1f C\\n\\nTime: %s", S.temp, t);
      discord("Smart Home Security Alert", msg, 15105570);
    }
  } else if (S.lightOn && secsSince(tLastMotion) >= LIGHT_HOLD) {
    S.lightOn = false;
  }
  digitalWrite(LIGHT_LED_PIN, S.lightOn ? HIGH : LOW);
}

// ---------------- web page on the Pico ----------------
void handlePage() {
  char page[1200];
  snprintf(page, sizeof page,
           "<html><head><meta charset='utf-8'><meta http-equiv='refresh' content='5'>"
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
           "</body></html>",
           S.temp, S.tempLimit, S.hot ? "TOO HOT" : "OK", S.sound, S.soundLimit, S.alarm ? "ON" : "off",
           S.motion ? "yes" : "no", S.lightOn ? "on" : "off", S.time, S.tempLimit, S.soundLimit);
  server.send(200, "text/html", page);
}

void handleSet() {
  if (server.hasArg("temp")) S.tempLimit = server.arg("temp").toFloat();
  if (server.hasArg("sound")) S.soundLimit = server.arg("sound").toFloat();
  Serial.printf("New limits: temp %.1f sound %.0f\n", S.tempLimit, S.soundLimit);
  handlePage();
}

void handleData() {
  char json[300];
  snprintf(json, sizeof json,
           "{\"temp\":%.2f,\"sound\":%.1f,\"motion\":%d,\"hot\":%s,\"alarm\":%s,\"light_on\":%s,"
           "\"temp_limit\":%.1f,\"sound_limit\":%.0f,\"time\":\"%s\"}",
           S.temp, S.sound, S.motion, S.hot ? "true" : "false", S.alarm ? "true" : "false",
           S.lightOn ? "true" : "false", S.tempLimit, S.soundLimit, S.time);
  server.send(200, "application/json", json);
}

bool serverStarted = false;
void startServer() {
  if (serverStarted) return;
  server.on("/", handlePage);
  server.on("/set", handleSet);
  server.on("/data", handleData);
  server.onNotFound(handlePage);
  server.begin();
  serverStarted = true;
}

// ---------------- main ----------------
unsigned long tRead, tSend, tBackend, tWifi;

void setup() {
  Serial.begin(115200);
  pinMode(LED_BUILTIN, OUTPUT);
  pinMode(ALARM_LED_PIN, OUTPUT);
  pinMode(LIGHT_LED_PIN, OUTPUT);
  if (USE_PIR) pinMode(PIR_PIN, INPUT);
  analogReadResolution(12);

  if (USE_SCREEN) {
    screenOk = tft.begin();
    if (screenOk) {
      tft.fillScreen(BLACK);
      tft.text("Smart Room", 34, 60, WHITE);
      tft.text("Connecting WiFi...", 10, 80, YELLOW);
      tft.show();
    } else {
      Serial.println("Screen failed");
    }
  }

  online = wifiConnect();
  if (online) {
    syncTime();
    Serial.print("Open in browser: http://");
    Serial.println(WiFi.localIP());
    startServer();
  }
  digitalWrite(LED_BUILTIN, online ? HIGH : LOW);

  tRead = millis() - READ_EVERY * 1000UL;
  tSend = tBackend = tWifi = millis();
  S.temp = readTemp();
}

void loop() {
  S.motion = readMotion();
  S.sound = readSound();
  if (S.sound > soundPeak) soundPeak = S.sound;
  if (S.sound > sendPeak) sendPeak = S.sound;
  if (S.sound > backendPeak) backendPeak = S.sound;
  if (S.motion) { sendMotion = 1; backendMotion = 1; }

  if (millis() - tRead >= READ_EVERY * 1000UL) {
    tRead = millis();
    S.temp = readTemp();
    localHHMM(S.time, sizeof S.time);
    Serial.printf("%s | temp %.1f | sound %.0f | motion %d\n", S.time, S.temp, soundPeak, S.motion);
    soundPeak = 0;
    checkTemperature();
    drawScreen();
  }

  checkSound();
  checkMotion();

  if (online && millis() - tSend >= SEND_EVERY * 1000UL) {
    tSend = millis();
    thingspeak();
  }
  if (online && millis() - tBackend >= BACKEND_EVERY * 1000UL) {
    tBackend = millis();
    backend();
  }

  if (online) server.handleClient();
  else delay(200);

  // reconnect if Wi-Fi dropped, or if we never got online
  if (millis() - tWifi >= 30000) {
    tWifi = millis();
    if (WiFi.status() != WL_CONNECTED) {
      online = false;
      digitalWrite(LED_BUILTIN, LOW);
      if (wifiConnect()) {
        online = true;
        digitalWrite(LED_BUILTIN, HIGH);
        startServer();
        if (!synced) syncTime();
      }
    }
  }
}
