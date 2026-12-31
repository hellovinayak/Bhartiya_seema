from __future__ import annotations
# ──────────────────────────────────────────────────────────────────────────────
# backend/config.py
# Centralised environment-variable configuration.
# All secrets are read from the project-root .env file.
# ──────────────────────────────────────────────────────────────────────────────
import os
from dotenv import load_dotenv

# Walk up one level from backend/ so we always load the project-root .env
load_dotenv(os.path.join(os.path.dirname(__file__), "..", ".env"))


def _csv(name: str, default: str) -> list[str]:
    return [item.strip() for item in os.environ.get(name, default).split(",") if item.strip()]


class Config:
    # ── Supabase (optional mirror of the local alert store) ───────────────────
    SUPABASE_URL: str  = os.environ.get("VITE_SUPABASE_URL", "")
    # Prefer the privileged service-role key for server-side writes
    SUPABASE_KEY: str  = (
        os.environ.get("SUPABASE_SERVICE_ROLE_KEY")
        or os.environ.get("VITE_SUPABASE_ANON_KEY", "")
    )

    # ── Email ─────────────────────────────────────────────────────────────────
    SMTP_SERVER:   str = os.environ.get("SMTP_SERVER",   "smtp.gmail.com")
    SMTP_PORT:     int = int(os.environ.get("SMTP_PORT", "587"))
    EMAIL_USER:    str = os.environ.get("EMAIL_USER",    "")
    EMAIL_PASS:    str = os.environ.get("EMAIL_PASS",    "")
    ADMIN_EMAIL:   str = os.environ.get("ADMIN_EMAIL",   "")

    # ── Admin auth ────────────────────────────────────────────────────────────
    # Generate the hash with:  python backend/hash_password.py
    ADMIN_USERNAME:      str = os.environ.get("ADMIN_USERNAME", "admin")
    ADMIN_PASSWORD_HASH: str = os.environ.get("ADMIN_PASSWORD_HASH", "")
    TOKEN_TTL_HOURS:     int = int(os.environ.get("TOKEN_TTL_HOURS", "8"))
    # Officer sessions stay signed in this long (sliding: renewed on use)
    SESSION_TTL_DAYS:    int = int(os.environ.get("SESSION_TTL_DAYS", "7"))
    # Allow anyone to create an officer account from the sign-up page
    ALLOW_SIGNUP:        bool = os.environ.get("ALLOW_SIGNUP", "true").lower() in ("1", "true", "yes")
    # New sign-ups wait for an admin to approve them before they can sign in
    SIGNUP_APPROVAL:     bool = os.environ.get("SIGNUP_APPROVAL", "true").lower() in ("1", "true", "yes")

    # ── CORS ──────────────────────────────────────────────────────────────────
    ALLOWED_ORIGINS: list[str] = _csv(
        "ALLOWED_ORIGINS", "http://localhost:5173,http://127.0.0.1:5173"
    )

    # ── Detection ─────────────────────────────────────────────────────────────
    MIN_CONFIDENCE:        float = float(os.environ.get("MIN_CONFIDENCE", "0.40"))
    ALERT_COOLDOWN_SECS:   int   = int(os.environ.get("ALERT_COOLDOWN_SECS", "60"))
    # With tracking, a *new* person/vehicle alerts again after this many seconds
    ALERT_MIN_GAP_SECS:    int   = int(os.environ.get("ALERT_MIN_GAP_SECS", "10"))
    # Track objects across frames (ByteTrack) to count each one once
    TRACKING:              bool  = os.environ.get("TRACKING", "true").lower() in ("1", "true", "yes")
    YOLO_MODEL:            str   = os.environ.get("YOLO_MODEL", "yolov8n.pt")
    # Classes that raise an alert (email + stored record). Other detections are
    # still drawn and counted, but do not alert.
    ALERT_CLASSES: list[str] = _csv(
        "ALERT_CLASSES", "person,car,truck,motorcycle,bus"
    )
    MAX_UPLOAD_MB:         float = float(os.environ.get("MAX_UPLOAD_MB", "5"))

    # ── Storage ───────────────────────────────────────────────────────────────
    FRAMES_DIR: str = os.path.join(os.path.dirname(__file__), "captured_frames")
    # 0 = keep frames forever (default). Set e.g. 7 to auto-delete older frames.
    FRAME_RETENTION_DAYS: int = int(os.environ.get("FRAME_RETENTION_DAYS", "0"))
    DB_PATH: str = os.environ.get(
        "ALERTS_DB_PATH", os.path.join(os.path.dirname(__file__), "alerts.db")
    )

    # ── Time zone used in emails ──────────────────────────────────────────────
    TIMEZONE: str = os.environ.get("TIMEZONE", "Asia/Kolkata")


cfg = Config()
os.makedirs(cfg.FRAMES_DIR, exist_ok=True)
