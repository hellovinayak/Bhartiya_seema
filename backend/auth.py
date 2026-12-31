from __future__ import annotations
# ──────────────────────────────────────────────────────────────────────────────
# backend/auth.py
# Accounts and sessions.
#   • Officer accounts live in SQLite (users table), passwords PBKDF2-hashed.
#   • The admin account comes from .env (ADMIN_USERNAME / ADMIN_PASSWORD_HASH).
#   • Sessions are stored in SQLite (only a SHA-256 of each token is kept), so
#     users stay signed in across page reloads and backend restarts.
# ──────────────────────────────────────────────────────────────────────────────
import hashlib
import hmac
import re
import secrets
import sqlite3
import threading
from datetime import datetime, timedelta, timezone
from typing import Optional

from fastapi import Header, HTTPException, Query

from config import cfg

_ALGO = "pbkdf2_sha256"
_ITERATIONS = 390_000
EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
ADMIN_SUBJECT = "admin"


# ── Password hashing ──────────────────────────────────────────────────────────

def hash_password(password: str, iterations: int = _ITERATIONS) -> str:
    salt = secrets.token_hex(16)
    digest = hashlib.pbkdf2_hmac("sha256", password.encode(), salt.encode(), iterations).hex()
    return f"{_ALGO}${iterations}${salt}${digest}"


def verify_password(password: str, stored: str) -> bool:
    try:
        algo, iterations, salt, digest = stored.split("$")
    except ValueError:
        return False
    if algo != _ALGO:
        return False
    candidate = hashlib.pbkdf2_hmac(
        "sha256", password.encode(), salt.encode(), int(iterations)
    ).hex()
    return hmac.compare_digest(candidate, digest)


# A real hash to compare against when the email is unknown, so response time
# does not reveal which emails have accounts.
_DUMMY_HASH = hash_password(secrets.token_hex(8), iterations=_ITERATIONS)


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _token_digest(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


# ── Storage ───────────────────────────────────────────────────────────────────

_SCHEMA = """
CREATE TABLE IF NOT EXISTS users (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    email         TEXT NOT NULL UNIQUE COLLATE NOCASE,
    name          TEXT NOT NULL,
    rank          TEXT NOT NULL DEFAULT 'Lieutenant',
    unit          TEXT NOT NULL DEFAULT 'Unassigned',
    role          TEXT NOT NULL DEFAULT 'officer',
    password_hash TEXT NOT NULL,
    lat           REAL,
    lng           REAL,
    created_at    TEXT NOT NULL,
    status        TEXT NOT NULL DEFAULT 'active',   -- pending | active | disabled
    last_seen     TEXT
);
CREATE TABLE IF NOT EXISTS sessions (
    token_hash  TEXT PRIMARY KEY,
    subject     TEXT NOT NULL,          -- user id, or 'admin'
    role        TEXT NOT NULL,
    created_at  TEXT NOT NULL,
    expires_at  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_subject ON sessions(subject);
"""


class AccountStore:
    def __init__(self, path: str) -> None:
        self._lock = threading.Lock()
        self._conn = sqlite3.connect(path, check_same_thread=False)
        self._conn.row_factory = sqlite3.Row
        with self._lock:
            self._conn.executescript(_SCHEMA)
            # Upgrade databases created before these columns existed
            cols = {r["name"] for r in self._conn.execute("PRAGMA table_info(users)")}
            if "status" not in cols:
                self._conn.execute("ALTER TABLE users ADD COLUMN status TEXT NOT NULL DEFAULT 'active'")
            if "last_seen" not in cols:
                self._conn.execute("ALTER TABLE users ADD COLUMN last_seen TEXT")
            self._conn.commit()

    # Users ---------------------------------------------------------------------

    def create_user(self, email: str, password: str, name: str, rank: str, unit: str,
                    lat: Optional[float] = None, lng: Optional[float] = None,
                    status: str = "active") -> dict:
        try:
            with self._lock:
                cur = self._conn.execute(
                    "INSERT INTO users (email, name, rank, unit, role, password_hash, lat, lng, created_at, status) "
                    "VALUES (?, ?, ?, ?, 'officer', ?, ?, ?, ?, ?)",
                    (email.strip().lower(), name.strip(), rank.strip() or "Lieutenant",
                     unit.strip() or "Unassigned", hash_password(password), lat, lng, _now().isoformat(), status),
                )
                self._conn.commit()
                user_id = cur.lastrowid
        except sqlite3.IntegrityError:
            raise HTTPException(status_code=409, detail="An account with this email already exists.")
        return self.get_user(user_id)  # type: ignore[return-value]

    def get_user(self, user_id: int) -> Optional[dict]:
        with self._lock:
            row = self._conn.execute("SELECT * FROM users WHERE id = ?", (user_id,)).fetchone()
        return dict(row) if row else None

    def find_by_email(self, email: str) -> Optional[dict]:
        with self._lock:
            row = self._conn.execute(
                "SELECT * FROM users WHERE email = ?", (email.strip().lower(),)
            ).fetchone()
        return dict(row) if row else None

    def list_users(self) -> list[dict]:
        with self._lock:
            rows = self._conn.execute("SELECT * FROM users ORDER BY created_at DESC").fetchall()
        return [dict(r) for r in rows]

    def update_user(self, user_id: int, **fields) -> Optional[dict]:
        allowed = {"status", "role", "lat", "lng", "last_seen", "password_hash", "name", "rank", "unit"}
        fields = {k: v for k, v in fields.items() if k in allowed}
        if fields:
            assignments = ", ".join(f"{k} = ?" for k in fields)
            with self._lock:
                self._conn.execute(f"UPDATE users SET {assignments} WHERE id = ?", (*fields.values(), user_id))
                self._conn.commit()
        return self.get_user(user_id)

    def touch(self, user_id: int) -> None:
        """Record activity, at most once a minute per user."""
        now = _now()
        cutoff = (now - timedelta(minutes=1)).isoformat()
        with self._lock:
            self._conn.execute(
                "UPDATE users SET last_seen = ? WHERE id = ? AND (last_seen IS NULL OR last_seen < ?)",
                (now.isoformat(), user_id, cutoff),
            )
            self._conn.commit()

    def revoke_user_sessions(self, user_id: int, keep_token: str = "") -> None:
        with self._lock:
            self._conn.execute(
                "DELETE FROM sessions WHERE subject = ? AND token_hash != ?",
                (str(user_id), _token_digest(keep_token) if keep_token else ""),
            )
            self._conn.commit()

    # Sessions ------------------------------------------------------------------

    def create_session(self, subject: str, role: str, ttl: timedelta) -> str:
        token = secrets.token_urlsafe(48)
        now = _now()
        with self._lock:
            self._conn.execute("DELETE FROM sessions WHERE expires_at <= ?", (now.isoformat(),))
            self._conn.execute(
                "INSERT INTO sessions (token_hash, subject, role, created_at, expires_at) VALUES (?, ?, ?, ?, ?)",
                (_token_digest(token), subject, role, now.isoformat(), (now + ttl).isoformat()),
            )
            self._conn.commit()
        return token

    def get_session(self, token: str) -> Optional[dict]:
        if not token:
            return None
        with self._lock:
            row = self._conn.execute(
                "SELECT * FROM sessions WHERE token_hash = ?", (_token_digest(token),)
            ).fetchone()
        if not row:
            return None
        session = dict(row)
        expires = datetime.fromisoformat(session["expires_at"])
        if expires <= _now():
            self.delete_session(token)
            return None
        # Sliding expiry for officer sessions: renew when less than half is left
        if session["role"] == "officer":
            ttl = timedelta(days=cfg.SESSION_TTL_DAYS)
            if expires - _now() < ttl / 2:
                with self._lock:
                    self._conn.execute(
                        "UPDATE sessions SET expires_at = ? WHERE token_hash = ?",
                        ((_now() + ttl).isoformat(), _token_digest(token)),
                    )
                    self._conn.commit()
        return session

    def delete_session(self, token: str) -> None:
        with self._lock:
            self._conn.execute("DELETE FROM sessions WHERE token_hash = ?", (_token_digest(token),))
            self._conn.commit()


accounts = AccountStore(cfg.DB_PATH)


# ── Public helpers ────────────────────────────────────────────────────────────

def login_configured() -> bool:
    return bool(cfg.ADMIN_PASSWORD_HASH)


def check_admin_credentials(username: str, password: str) -> bool:
    if not login_configured():
        return False
    user_ok = hmac.compare_digest(username.strip().lower(), cfg.ADMIN_USERNAME.lower())
    pass_ok = verify_password(password, cfg.ADMIN_PASSWORD_HASH)
    return user_ok and pass_ok


def check_officer_credentials(email: str, password: str) -> Optional[dict]:
    """The user row if the password matches (status is checked by the caller)."""
    user = accounts.find_by_email(email)
    ok = verify_password(password, user["password_hash"] if user else _DUMMY_HASH)
    return user if (user and ok) else None


ONLINE_WINDOW = timedelta(minutes=5)


def _is_online(last_seen: Optional[str]) -> bool:
    if not last_seen:
        return False
    try:
        return _now() - datetime.fromisoformat(last_seen) < ONLINE_WINDOW
    except ValueError:
        return False


def issue_admin_token() -> str:
    return accounts.create_session(ADMIN_SUBJECT, "admin", timedelta(hours=cfg.TOKEN_TTL_HOURS))


def issue_user_token(user: dict) -> str:
    return accounts.create_session(str(user["id"]), "officer", timedelta(days=cfg.SESSION_TTL_DAYS))


def revoke_token(token: str) -> None:
    accounts.delete_session(token)


def public_user(user: dict) -> dict:
    return {
        "id": f"u{user['id']}",
        "email": user["email"],
        "name": user["name"],
        "rank": user["rank"],
        "unit": user["unit"],
        "role": user["role"],
        "location": {"lat": user["lat"] if user["lat"] is not None else 32.7177,
                     "lng": user["lng"] if user["lng"] is not None else 74.8573},
        "online": _is_online(user.get("last_seen")),
        "lastSeen": user.get("last_seen") or user["created_at"],
    }


def admin_user_view(user: dict) -> dict:
    """Public fields plus account status, for the admin user list."""
    return {**public_user(user), "status": user["status"], "createdAt": user["created_at"]}


def admin_profile() -> dict:
    return {
        "id": "admin",
        "email": f"{cfg.ADMIN_USERNAME}@command.local",
        "name": "Battalion Admin",
        "rank": "Commandant",
        "unit": "Battalion Command",
        "role": "admin",
        "location": {"lat": 32.7177, "lng": 74.8573},
        "online": True,
        "lastSeen": _now().isoformat(),
    }


# ── FastAPI dependencies ──────────────────────────────────────────────────────

def _bearer(authorization: str) -> str:
    scheme, _, token = authorization.partition(" ")
    return token if scheme.lower() == "bearer" else ""


def session_from_token(token: str) -> Optional[dict]:
    """Valid session for an admin or an active account, else None."""
    session = accounts.get_session(token)
    if not session or session["role"] == "admin":
        return session
    user = accounts.get_user(int(session["subject"]))
    if not user or user["status"] != "active":
        accounts.delete_session(token)
        return None
    accounts.touch(user["id"])
    session["user"] = user
    return session


async def require_session(
    authorization: str = Header(default=""),
    token: str = Query(default="", description="Session token (for <img> and WebSocket URLs)"),
) -> dict:
    """Any signed-in user (officer or admin). Token via header or ?token=."""
    raw = _bearer(authorization) or token
    session = session_from_token(raw)
    if not session:
        raise HTTPException(status_code=401, detail="Sign in required.")
    session["token"] = raw
    return session


async def require_admin(authorization: str = Header(default="")) -> str:
    """Admin only. Returns the token."""
    raw = _bearer(authorization)
    session = session_from_token(raw)
    if not session or session["role"] != "admin":
        raise HTTPException(status_code=401, detail="Admin authentication required.")
    return raw
