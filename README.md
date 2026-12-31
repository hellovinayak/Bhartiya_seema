# Bhartiya Seema Surveillance System 🇮🇳🛡️

The **Bhartiya Seema Surveillance System** is a fully integrated, real-time surveillance and tactical response platform designed to modernize border security operations. The platform uses advanced AI object detection to identify threats, streams live incident data, and provides an interactive admin dashboard for real-time tracking, dispatching field officers, and reporting resolution.

## 🚀 Core Features

- **Live AI detection with tracking**: YOLOv8 + ByteTrack. Each person or vehicle gets a track ID and is counted once; a new person entering the view raises an alert.
- **Alerts with evidence**: captured frame, confidence, location and email status for every alert, pushed live to every signed-in screen.
- **Shared incidents**: incidents, notes, dispatches and the activity log are stored on the backend, so every officer and the admin see the same data, live.
- **Officer positions**: officers' GPS positions (from the map's Live GPS or their profile) appear on everyone's map.
- **Accounts with approval**: officers sign up, an admin approves them, and can later disable, re-enable, promote to commander or reset passwords.
- **Maps**: Road, Satellite, Terrain and Dark views from free sources with no key (OpenStreetMap, OSM Humanitarian, Esri imagery/topo/dark, OpenTopoMap), plus Google Maps when `VITE_GOOGLE_MAPS_API_KEY` is set. Pick the source from the map's dropdown; the choice is remembered.
- **Night-vision surveillance view** and CSV export.

## 📸 Screenshots

> Demo data: sample officers and the public Ultralytics test images.

| Sign in | Overview |
|---|---|
| ![Sign in](docs/screenshots/01-login.png) | ![Overview](docs/screenshots/02-dashboard.png) |

| Surveillance (night vision + tracking) | Alerts |
|---|---|
| ![Surveillance](docs/screenshots/07-surveillance.png) | ![Alerts](docs/screenshots/03-alerts.png) |

| Incidents | Incident detail |
|---|---|
| ![Incidents](docs/screenshots/04-incidents.png) | ![Incident detail](docs/screenshots/05-incident-detail.png) |

| Map (free terrain map) | Profile |
|---|---|
| ![Map](docs/screenshots/06-map.png) | ![Profile](docs/screenshots/09-profile.png) |

| Command (admin) | Users (admin approval) |
|---|---|
| ![Command](docs/screenshots/10-admin-dashboard.png) | ![Users](docs/screenshots/11-admin-users.png) |

## 🛠️ Technology Stack

**Frontend**
- React, Vite, TypeScript, Tailwind CSS
- Leaflet maps
- Accounts and sessions: the Python backend
- All data (alerts, incidents, officers, activity) comes from the Python backend

**Backend / AI**
- Python, FastAPI
- YOLOv8 (`yolov8n.pt` / `yolov8s.pt`) via Ultralytics
- SQLite (`backend/alerts.db`) for alerts, accounts, sessions and incidents; Supabase is an optional mirror for alerts
- ByteTrack (via Ultralytics, needs `lap`) for object tracking
- Gmail SMTP for email alerts

## 🔄 How It Works

1. **Detection**: the Surveillance page sends camera or video frames to `POST /detect`. YOLOv8 runs in a worker thread, so the server stays responsive.
2. **Tracking**: each browser session is its own camera stream with its own tracker, so objects keep the same ID from frame to frame. Session totals count unique objects, not frames.
3. **Alert decision**: when a *new* tracked object of an `ALERT_CLASSES` class appears (at most once per `ALERT_MIN_GAP_SECS` per class), the backend saves the annotated frame, stores an alert, and emails the admin in the background. Objects the tracker can't follow fall back to the per-class `ALERT_COOLDOWN_SECS`. `email_sent` records whether the email really went out.
4. **Live updates**: new alerts, incident changes, officer positions and activity are pushed over the `/ws` WebSocket, so every screen updates without a refresh.
5. **Action**: officers open incidents from alerts, add notes, dispatch the nearest officer and resolve them; the activity log records who did what.

## 🔐 Accounts & Security

- **Officers** sign up and sign in with email + password. Accounts live in the backend database (`backend/alerts.db`); passwords are PBKDF2-hashed.
- **Admin** signs in with the username from `ADMIN_USERNAME` (on the normal login page or `/admin/login`). The password is stored only as a hash in `ADMIN_PASSWORD_HASH`.
- **Sessions persist**: the token is kept in the browser, so you stay signed in across reloads and new tabs until you log out. Officer sessions last `SESSION_TTL_DAYS` (default 7, renewed while you use the site); admin sessions last `TOKEN_TTL_HOURS` (default 8). Sessions are stored server-side (hashed) and survive backend restarts.
- Everything except `/health` and the sign-in/sign-up endpoints requires a session: alerts, frames, detection, reports, stats and the live WebSocket. Changing AI settings requires the admin.
- **Approval**: new sign-ups wait in the admin's **Users** page until approved (`SIGNUP_APPROVAL=true`, default). The admin can disable an account (signed out at once), re-enable it, make someone a *commander* (can delete incidents) or reset their password (a one-time temporary password is shown).
- Officers can edit their own details and change their password from **Profile** (other devices are signed out).
- Set `ALLOW_SIGNUP=false` to stop self-registration entirely.

## ⚙️ Setup

### 1. Environment
Copy `.env.example` to `.env` and fill it in. Then create the admin password hash:
```bash
venv/bin/python backend/hash_password.py      # prints ADMIN_PASSWORD_HASH=...
```
Paste that line into `.env`.

### 2. Backend
```bash
python -m venv venv && source venv/bin/activate
pip install -r backend/requirements.txt
cd backend && uvicorn main:app --host 127.0.0.1 --port 8000
```
Check: `curl localhost:8000/health` reports model, email and admin-login status.

### 3. Frontend
```bash
cd frontend
npm install
npm run dev        # http://localhost:5173
```

### 4. Tests
```bash
venv/bin/python -m pip install pytest
venv/bin/python -m pytest backend/tests -q
cd frontend && npx tsc -b --noEmit && npm run lint
```

## 🎛️ Useful settings (`.env`)

| Setting | Default | Meaning |
|---|---|---|
| `ALERT_CLASSES` | `person,car,truck,motorcycle,bus` | COCO classes that raise alerts |
| `ALERT_COOLDOWN_SECS` | `60` | Gap between alerts for the same class when tracking can't follow an object |
| `ALERT_MIN_GAP_SECS` | `10` | With tracking: minimum gap before a *new* object of the same class alerts again |
| `TRACKING` | `true` | Track objects across frames (count each once) |
| `SIGNUP_APPROVAL` | `true` | New accounts need admin approval |
| `ALLOW_SIGNUP` | `true` | Show / allow self sign-up |
| `MIN_CONFIDENCE` | `0.40` | Detection threshold |
| `FRAME_RETENTION_DAYS` | `0` | Auto-delete captured frames older than N days (0 = keep forever) |
| `MAX_UPLOAD_MB` | `5` | Largest frame accepted |
| `TIMEZONE` | `Asia/Kolkata` | Time zone used in alert emails |
