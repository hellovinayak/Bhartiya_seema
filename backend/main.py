from __future__ import annotations
# ──────────────────────────────────────────────────────────────────────────────
# backend/main.py
# FastAPI application entry-point.
#
# Endpoints
# ─────────────────────────────────────────────────
#   GET  /health           — liveness probe                         (public)
#   POST /auth/register    — create an officer account → session   (public)
#   POST /auth/login       — officer email or admin username        (public)
#   GET  /auth/me          — who is signed in                       (signed in)
#   POST /auth/logout      — end the session                        (signed in)
#   POST /login            — admin login (kept for compatibility)   (public)
#   GET  /stats            — session-level detection counters       (signed in)
#   GET  /alerts           — recent alert history                   (signed in)
#   GET  /frames/{name}    — captured alert frame (JPEG)            (signed in, ?token=)
#   POST /detect           — submit a video frame for YOLOv8        (signed in)
#   POST /reports          — manual tactical report                 (signed in)
#   POST /start-detection  — reset per-session counters             (signed in)
#   GET  /settings         — model / threshold / alert classes      (signed in)
#   POST /settings         — change model / threshold / classes     (admin)
#   WS   /ws?token=        — live detection + alert broadcast       (signed in)
# ──────────────────────────────────────────────────────────────────────────────
import asyncio
import os
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from typing import Optional

from fastapi import (
    Depends, FastAPI, File, HTTPException, Query, UploadFile, WebSocket, WebSocketDisconnect,
)
from fastapi.concurrency import run_in_threadpool
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field

import auth
from config import cfg
from database import alert_db
from detector import AVAILABLE_MODELS, ObjectDetector
from email_service import EmailService


def _now() -> datetime:
    return datetime.now(timezone.utc)


# ── Singletons ─────────────────────────────────────────────────────────────────
try:
    detector: Optional[ObjectDetector] = ObjectDetector()
except Exception as exc:
    print(f"❌ Failed to load YOLOv8 model: {exc}")
    detector = None

email_svc = EmailService()


async def _frame_janitor() -> None:
    """Delete old captured frames at startup and then every 6 hours."""
    while True:
        removed = await run_in_threadpool(ObjectDetector.cleanup_old_frames, cfg.FRAME_RETENTION_DAYS)
        if removed:
            print(f"🧹 Removed {removed} frames older than {cfg.FRAME_RETENTION_DAYS} days")
        await asyncio.sleep(6 * 3600)


@asynccontextmanager
async def lifespan(_app: FastAPI):
    if not auth.login_configured():
        print("⚠️  ADMIN_PASSWORD_HASH is not set — admin login is disabled. "
              "Run: python backend/hash_password.py")
    task = asyncio.create_task(_frame_janitor())
    yield
    task.cancel()


# ── App setup ─────────────────────────────────────────────────────────────────
app = FastAPI(
    title="Bhartiya Seema AI Engine",
    description="Real-time YOLOv8 border surveillance backend",
    version="3.1.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=cfg.ALLOWED_ORIGINS,
    allow_credentials=True,
    allow_methods=["GET", "POST"],
    allow_headers=["*"],
)


@app.get("/frames/{name}", tags=["Alerts"])
async def get_frame(name: str, _s: dict = Depends(auth.require_session)):
    """Captured alert frame. Pass the session token as ?token= in <img> URLs."""
    if os.path.basename(name) != name or not name.endswith(".jpg"):
        raise HTTPException(status_code=404, detail="Not found")
    path = os.path.join(cfg.FRAMES_DIR, name)
    if not os.path.isfile(path):
        raise HTTPException(status_code=404, detail="Not found")
    return FileResponse(path, media_type="image/jpeg", headers={"Cache-Control": "private, max-age=86400"})


# ── WebSocket connection pool ─────────────────────────────────────────────────
active_connections: set[WebSocket] = set()


async def broadcast(event: dict) -> None:
    for connection in list(active_connections):
        try:
            await connection.send_json(event)
        except Exception:
            active_connections.discard(connection)


# ── Session state ──────────────────────────────────────────────────────────────
session_stats: dict = {
    "total_people":   0,
    "total_vehicles": 0,
    "total_alerts":   0,
    "start_time":     _now().isoformat(),
}
VEHICLE_CLASSES = ("car", "truck", "bus", "motorcycle")

# Cooldown tracking: detected class → last alert time
_last_alert_time: dict[str, datetime] = {}


def _cooldown_ok(cls_name: str) -> bool:
    last = _last_alert_time.get(cls_name)
    return last is None or (_now() - last).total_seconds() >= cfg.ALERT_COOLDOWN_SECS


def _location(lat: Optional[float], lng: Optional[float]) -> Optional[dict]:
    if lat is None or lng is None:
        return None
    if not (-90 <= lat <= 90 and -180 <= lng <= 180):
        raise HTTPException(status_code=400, detail="Invalid coordinates.")
    return {"lat": lat, "lng": lng}


async def _send_email_and_record(alert_id: int, cls_name: str, conf: float,
                                 frame_path: Optional[str], location: Optional[dict]) -> None:
    sent = await email_svc.send_alert(cls_name, conf, frame_path, location)
    await run_in_threadpool(alert_db.mark_email_sent, alert_id, sent)
    await broadcast({"type": "alert_email", "id": alert_id, "email_sent": sent})


async def _raise_alert(cls_name: str, conf: float, count: int, frame_path: Optional[str],
                       location: Optional[dict], source: str) -> dict:
    record = await run_in_threadpool(
        alert_db.insert_alert, cls_name, conf, frame_path, location, count, source
    )
    session_stats["total_alerts"] += 1
    await broadcast({"type": "alert", "alert": record})
    asyncio.create_task(_send_email_and_record(record["id"], cls_name, conf, frame_path, location))
    return record


# ══════════════════════════════════════════════════════════════════════════════
# ROUTES
# ══════════════════════════════════════════════════════════════════════════════

@app.websocket("/ws")
async def websocket_endpoint(websocket: WebSocket, token: str = ""):
    if not await run_in_threadpool(auth.session_from_token, token):
        await websocket.close(code=4401)  # not signed in
        return
    await websocket.accept()
    active_connections.add(websocket)
    try:
        while True:
            await websocket.receive_text()   # heartbeat / keep-alive
    except (WebSocketDisconnect, Exception):
        active_connections.discard(websocket)


@app.get("/health", tags=["System"])
async def health():
    return {
        "status":    "ok",
        "model":     "loaded" if detector else "unavailable",
        "email":     "configured" if email_svc.configured else "not configured",
        "admin_login": "configured" if auth.login_configured() else "not configured",
        "timestamp": _now().isoformat(),
    }


@app.get("/stats", tags=["System"])
async def get_stats(_s: dict = Depends(auth.require_session)):
    return session_stats


@app.post("/start-detection", tags=["Detection"])
async def start_detection(_s: dict = Depends(auth.require_session)):
    """Reset per-session counters when a monitoring session begins."""
    session_stats.update({
        "total_people": 0, "total_vehicles": 0, "total_alerts": 0,
        "start_time": _now().isoformat(),
    })
    _last_alert_time.clear()
    return {"status": "ok", "message": "Detection session started."}


@app.post("/detect", tags=["Detection"])
async def detect_objects(
    file: UploadFile = File(...),
    lat:  Optional[float] = Query(None, description="Device latitude"),
    lng:  Optional[float] = Query(None, description="Device longitude"),
    _s: dict = Depends(auth.require_session),
):
    """
    Run YOLOv8 on one JPEG/PNG frame. If an alert class is detected and its
    cooldown has passed, the annotated frame is saved, an alert is stored and
    broadcast, and an email is sent in the background.
    """
    if detector is None:
        raise HTTPException(status_code=503, detail="YOLOv8 model not available.")

    max_bytes = int(cfg.MAX_UPLOAD_MB * 1024 * 1024)
    image_bytes = await file.read(max_bytes + 1)
    if len(image_bytes) > max_bytes:
        raise HTTPException(status_code=413, detail=f"Frame larger than {cfg.MAX_UPLOAD_MB} MB.")

    location = _location(lat, lng)

    # Inference is CPU-heavy: keep it off the event loop
    result = await run_in_threadpool(detector.detect, image_bytes)
    if "error" in result:
        raise HTTPException(status_code=400, detail=result["error"])

    counts: dict[str, int]  = result["counts"]
    predictions: list[dict] = result["predictions"]

    session_stats["total_people"]   += counts.get("person", 0)
    session_stats["total_vehicles"] += sum(counts.get(v, 0) for v in VEHICLE_CLASSES)

    # Which alert classes are due (past cooldown)?
    due: list[str] = []
    for p in predictions:
        cls_name = p["class"]
        if p["is_alert"] and cls_name not in due and _cooldown_ok(cls_name):
            due.append(cls_name)

    frame_url: Optional[str] = None
    alerts: list[dict] = []
    if due:
        for cls_name in due:
            _last_alert_time[cls_name] = _now()
        saved_path = await run_in_threadpool(ObjectDetector.save_frame, result["annotated"])
        frame_url = f"/frames/{os.path.basename(saved_path)}"
        for cls_name in due:
            conf = max(p["score"] for p in predictions if p["class"] == cls_name)
            alerts.append(await _raise_alert(
                cls_name, conf, counts.get(cls_name, 1), saved_path, location, "yolo"
            ))

    if predictions and location:
        asyncio.create_task(broadcast({
            "type": "detection",
            "timestamp": _now().isoformat(),
            "location": location,
            "predictions": predictions,
            "counts": counts,
        }))

    return {
        "status":          "success",
        "counts":          counts,
        "predictions":     predictions,
        "alert_triggered": result["alert_triggered"],
        "alert_sent":      bool(alerts),
        "alerts":          alerts,
        "frame_url":       frame_url,
    }


@app.get("/alerts", tags=["Alerts"])
async def get_alerts(limit: int = Query(50, ge=1, le=200), _s: dict = Depends(auth.require_session)):
    return {"alerts": await run_in_threadpool(alert_db.get_alerts, limit)}


class ReportIn(BaseModel):
    counts: dict[str, int] = Field(default_factory=dict)
    lat: Optional[float] = None
    lng: Optional[float] = None


@app.post("/reports", tags=["Alerts"])
async def save_report(report: ReportIn, _s: dict = Depends(auth.require_session)):
    """Manual tactical report from the Surveillance page: one alert per class."""
    location = _location(report.lat, report.lng)
    counts = {k: v for k, v in report.counts.items() if 0 < v <= 500}
    if not counts:
        raise HTTPException(status_code=400, detail="Report has no detections.")
    if len(counts) > 20:
        raise HTTPException(status_code=400, detail="Too many classes in one report.")

    alerts = [
        await _raise_alert(cls_name[:40], 0.85, count, None, location, "manual")
        for cls_name, count in counts.items()
    ]
    return {"status": "success", "alerts": alerts}


class LoginIn(BaseModel):
    username: str = ""          # admin username (legacy /login)
    email: str = ""             # officer email, or the admin username
    password: str = ""


class RegisterIn(BaseModel):
    name: str = Field(..., min_length=2, max_length=80)
    email: str = Field(..., max_length=120)
    password: str = Field(..., min_length=8, max_length=128)
    rank: str = Field("Lieutenant", max_length=40)
    unit: str = Field("Unassigned", max_length=80)
    lat: Optional[float] = None
    lng: Optional[float] = None


async def _admin_login(username: str, password: str) -> dict:
    if not auth.login_configured():
        raise HTTPException(
            status_code=503,
            detail="Admin login is not configured on the server (ADMIN_PASSWORD_HASH).",
        )
    if not await run_in_threadpool(auth.check_admin_credentials, username, password):
        await asyncio.sleep(0.5)  # slow down guessing
        raise HTTPException(status_code=401, detail="Invalid credentials")
    token = await run_in_threadpool(auth.issue_admin_token)
    return {"status": "success", "role": "admin", "token": token, "user": auth.admin_profile()}


@app.post("/auth/login", tags=["Auth"])
async def auth_login(data: LoginIn):
    """Officers sign in with email; the admin signs in with the admin username."""
    identifier = (data.email or data.username).strip()
    if "@" not in identifier:
        return await _admin_login(identifier, data.password)
    user = await run_in_threadpool(auth.check_officer_credentials, identifier, data.password)
    if not user:
        await asyncio.sleep(0.5)
        raise HTTPException(status_code=401, detail="Invalid email or password")
    token = await run_in_threadpool(auth.issue_user_token, user)
    return {"status": "success", "role": user["role"], "token": token, "user": auth.public_user(user)}


@app.post("/auth/register", tags=["Auth"])
async def auth_register(data: RegisterIn):
    if not cfg.ALLOW_SIGNUP:
        raise HTTPException(status_code=403, detail="Sign-up is disabled. Ask an admin for an account.")
    if not auth.EMAIL_RE.match(data.email.strip()):
        raise HTTPException(status_code=400, detail="Enter a valid email address.")
    location = _location(data.lat, data.lng)
    user = await run_in_threadpool(
        auth.accounts.create_user, data.email, data.password, data.name, data.rank, data.unit,
        location["lat"] if location else None, location["lng"] if location else None,
    )
    token = await run_in_threadpool(auth.issue_user_token, user)
    return {"status": "success", "role": user["role"], "token": token, "user": auth.public_user(user)}


@app.get("/auth/me", tags=["Auth"])
async def auth_me(session: dict = Depends(auth.require_session)):
    if session["role"] == "admin":
        return {"role": "admin", "user": auth.admin_profile()}
    user = await run_in_threadpool(auth.accounts.get_user, int(session["subject"]))
    if not user:
        await run_in_threadpool(auth.revoke_token, session["token"])
        raise HTTPException(status_code=401, detail="Account no longer exists.")
    return {"role": user["role"], "user": auth.public_user(user)}


@app.post("/auth/logout", tags=["Auth"])
async def auth_logout(session: dict = Depends(auth.require_session)):
    await run_in_threadpool(auth.revoke_token, session["token"])
    return {"status": "success"}


@app.post("/login", tags=["Auth"])
async def login(data: LoginIn):
    """Admin login (legacy endpoint used by /admin/login)."""
    return await _admin_login(data.username or data.email, data.password)


@app.post("/logout", tags=["Auth"])
async def logout(token: str = Depends(auth.require_admin)):
    await run_in_threadpool(auth.revoke_token, token)
    return {"status": "success"}


@app.get("/settings", tags=["System"])
async def get_settings(_s: dict = Depends(auth.require_session)):
    if detector is None:
        raise HTTPException(status_code=503, detail="YOLOv8 model not available.")
    return {
        **detector.settings(),
        "all_classes": detector.class_names(),
        "available_models": [
            {"id": "yolov8n.pt", "name": "Nano (yolov8n.pt)", "description": "Fastest, lower accuracy, good for weak hardware"},
            {"id": "yolov8s.pt", "name": "Small (yolov8s.pt)", "description": "Great balance of speed and detection accuracy"},
            {"id": "yolov8m.pt", "name": "Medium (yolov8m.pt)", "description": "High accuracy, moderate resource usage (downloads on first use)"},
            {"id": "yolov8l.pt", "name": "Large (yolov8l.pt)", "description": "Excellent accuracy, resource heavy (downloads on first use)"},
        ],
    }


class SettingsIn(BaseModel):
    model_config = {"protected_namespaces": ()}
    model_name: Optional[str] = None
    min_confidence: Optional[float] = Field(None, ge=0.10, le=0.95)
    alert_classes: Optional[list[str]] = None


@app.post("/settings", tags=["System"])
async def update_settings(data: SettingsIn, _token: str = Depends(auth.require_admin)):
    if detector is None:
        raise HTTPException(status_code=503, detail="YOLOv8 model not available.")
    if data.model_name is not None and data.model_name not in AVAILABLE_MODELS:
        raise HTTPException(
            status_code=400, detail=f"Unsupported model. Choose one of: {', '.join(AVAILABLE_MODELS)}"
        )
    if data.alert_classes is not None:
        unknown = set(data.alert_classes) - set(detector.class_names())
        if unknown:
            raise HTTPException(status_code=400, detail=f"Unknown classes: {', '.join(sorted(unknown))}")

    try:
        updated = await run_in_threadpool(
            detector.update_settings, data.model_name, data.min_confidence, data.alert_classes
        )
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Failed to apply settings: {exc}")
    return {"status": "success", "message": "Settings updated successfully", "settings": updated}


if __name__ == "__main__":
    import uvicorn
    uvicorn.run("main:app", host="0.0.0.0", port=8000, reload=True)
