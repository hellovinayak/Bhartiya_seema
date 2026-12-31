# Bhartiya Seema Surveillance System 🇮🇳🛡️

The **Bhartiya Seema Surveillance System** is a fully integrated, real-time surveillance and tactical response platform designed to modernize border security operations. The platform uses advanced AI object detection to identify threats, streams live incident data, and provides an interactive admin dashboard for real-time tracking, dispatching field officers, and reporting resolution.

## 🚀 Core Features

- **Live AI Object Detection**: Powered by YOLOv8, the backend precisely detects multiple threat classes (people, vehicles, specific objects) in real-time.
- **Geolocation Tracking & Map Integration**: Plots identified threats onto an interactive map with their precise coordinates.
- **Real-Time Event Pipeline**: Replaces static mock data with a live, robust Supabase-backed event architecture to instantly sync events across all endpoints.
- **Interactive Admin Dashboard**: A comprehensive command center to monitor live incidents, review alerts, and dispatch corresponding field officers.
- **Tactical Response workflows**: End-to-end incident reporting to trace from the initial alert down to resolution.
- **Secure Authentication**: Immersive military-themed portal equipped with strict, role-based secure login and registration.

## 🛠️ Technology Stack

**Frontend**
- React, Vite, TypeScript, Tailwind CSS
- Leaflet maps
- Accounts and sessions: the Python backend
- Incidents/officer map data: kept in the browser, or Firebase (optional) when configured

**Backend / AI**
- Python, FastAPI
- YOLOv8 (`yolov8n.pt` / `yolov8s.pt`) via Ultralytics
- SQLite (`backend/alerts.db`) as the alert store; Supabase is an optional mirror
- Gmail SMTP for email alerts

## 🔄 How It Works

1. **Detection**: the Surveillance page sends camera or video frames to `POST /detect`. YOLOv8 runs in a worker thread, so the server stays responsive.
2. **Alert decision**: if a class in `ALERT_CLASSES` is detected and its cooldown (`ALERT_COOLDOWN_SECS`, default 60 s) has passed, the backend saves the annotated frame, stores an alert in SQLite, and emails the admin in the background. `email_sent` records whether the email really went out.
3. **Live updates**: every new alert is pushed over the `/ws` WebSocket. The officer dashboard, alerts list and admin dashboard update instantly, with no page refresh.
4. **Action**: officers create and dispatch incidents from the dashboard (incidents are still kept in the browser, or Firebase if configured).

## 🔐 Accounts & Security

- **Officers** sign up and sign in with email + password. Accounts live in the backend database (`backend/alerts.db`); passwords are PBKDF2-hashed.
- **Admin** signs in with the username from `ADMIN_USERNAME` (on the normal login page or `/admin/login`). The password is stored only as a hash in `ADMIN_PASSWORD_HASH`.
- **Sessions persist**: the token is kept in the browser, so you stay signed in across reloads and new tabs until you log out. Officer sessions last `SESSION_TTL_DAYS` (default 7, renewed while you use the site); admin sessions last `TOKEN_TTL_HOURS` (default 8). Sessions are stored server-side (hashed) and survive backend restarts.
- Everything except `/health` and the sign-in/sign-up endpoints requires a session: alerts, frames, detection, reports, stats and the live WebSocket. Changing AI settings requires the admin.
- Set `ALLOW_SIGNUP=false` to stop self-registration.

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
| `ALERT_COOLDOWN_SECS` | `60` | Minimum gap between alerts for the same class |
| `MIN_CONFIDENCE` | `0.40` | Detection threshold |
| `FRAME_RETENTION_DAYS` | `0` | Auto-delete captured frames older than N days (0 = keep forever) |
| `MAX_UPLOAD_MB` | `5` | Largest frame accepted |
| `TIMEZONE` | `Asia/Kolkata` | Time zone used in alert emails |
