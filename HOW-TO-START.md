# Smart Room – how to start everything

## Turning it off
1. Terminal where the backend runs: press **Control + C**.
2. Unplug the Pico.
3. Turn off the iPhone hotspot.

Nothing is lost: readings stay in `backend/smartroom.db`, and the code stays on the Pico.

---

## Starting it again (about 3 minutes)

### 1. iPhone hotspot
- Settings → **Personal Hotspot** → **Allow Others to Join: ON**
- **Maximise Compatibility: ON** (the Pico only works on 2.4 GHz)
- Keep that screen open for a moment.

### 2. Mac on the same hotspot
- Click the Wi-Fi icon in the menu bar → choose **Zeeshaniphone**.

### 3. Check the Mac's address
Open **Terminal** (Cmd + Space → Terminal):
```bash
ipconfig getifaddr en0
```
- If it says **172.20.10.3**, go to step 4.
- If it's a **different number**, put it in `secrets.py`:
  ```python
  BACKEND_URL = "http://NEW_NUMBER:3000/api/readings"
  ```
  then plug in the Pico and upload it:
  ```bash
  cd ~/Desktop/"HOME APPLIANCES"
  python3 -m mpremote cp secrets.py :secrets.py
  python3 -m mpremote reset
  ```

### 4. Start the backend + dashboard
```bash
cd ~/Desktop/"HOME APPLIANCES"/backend
npm run dev
```
Wait for:
```
Smart Room backend running on http://localhost:3000
Dashboard: http://localhost:3000/   WebSocket: ws://localhost:3000/ws
```
Keep this Terminal window open.

### 5. Plug in the Pico
- The TFT switch on the board must be **ON**.
- The screen shows "Connecting WiFi…", then **WiFi OK** and the Pico's address.
- The Pico starts sending readings every 10 seconds by itself.

### 6. Open the dashboard
Chrome: **http://localhost:3000**
- The dot at the top says **● Live**.
- New readings appear every 10 seconds.

### 7. (Optional) Postman
- Open Postman → **Smart Room Backend** → click a request → **Send**.
- Or **⋯ → Run** to run all tests.

---

## Useful addresses (Chrome)
| Address | Shows |
|---|---|
| http://localhost:3000 | Dashboard |
| http://localhost:3000/api/health | Server check |
| http://localhost:3000/api/readings | All readings (JSON) |
| http://172.20.10.2/ | The Pico's own small web page |

## Pico commands (run in the `HOME APPLIANCES` folder)
| Command | Does |
|---|---|
| `python3 -m mpremote run main.py` | Run and watch the output (Ctrl + C to stop) |
| `python3 -m mpremote reset` | Restart the Pico (it runs main.py by itself) |
| `python3 -m mpremote cp main.py :main.py` | Upload a changed main.py |
| `python3 -m mpremote cp secrets.py :secrets.py` | Upload changed secrets |
| `python3 -m mpremote ls` | List files on the Pico |

Close other programs using the Pico (VS Code Pico extension, `screen`) before using these.

## Backend commands (run in the `backend` folder)
| Command | Does |
|---|---|
| `npm run dev` | Start + auto-restart when code changes |
| `npm start` | Start normally |
| **Control + C** | Stop |
| `npm install` | Reinstall libraries (new computer) |

---

## If something doesn't work
| Problem | Fix |
|---|---|
| Dashboard says **Reconnecting…** / Chrome can't open the page | Backend not running → step 4 |
| **address already in use** | Server already running elsewhere: `kill $(lsof -t -i:3000)` then `npm run dev` |
| Pico screen says **WiFi offline** | Hotspot off or Maximise Compatibility off → step 1, then unplug/replug the Pico |
| Dashboard banner **"No new data"** | Pico not sending: check the Mac address (step 3) and that the Mac is on the hotspot |
| Pico prints **Backend failed** | Same as above: wrong address in `secrets.py`, or backend not running |
| Screen blank | TFT switch ON? |
| `mpremote` says the port is in use | Close VS Code's Pico connection or the `screen` window |
| Postman: **Could not send request** | Backend not running → step 4 |
