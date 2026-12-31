from __future__ import annotations
# ──────────────────────────────────────────────────────────────────────────────
# backend/auth.py
# Admin password hashing (PBKDF2, standard library only) and bearer tokens.
# ──────────────────────────────────────────────────────────────────────────────
import hashlib
import hmac
import secrets
from datetime import datetime, timedelta, timezone

from fastapi import Header, HTTPException

from config import cfg

_ALGO = "pbkdf2_sha256"
_ITERATIONS = 390_000

# In-memory token store  { token: expiry }. Tokens are lost on restart.
_tokens: dict[str, datetime] = {}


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


def login_configured() -> bool:
    return bool(cfg.ADMIN_PASSWORD_HASH)


def check_credentials(username: str, password: str) -> bool:
    if not login_configured():
        return False
    user_ok = hmac.compare_digest(username, cfg.ADMIN_USERNAME)
    pass_ok = verify_password(password, cfg.ADMIN_PASSWORD_HASH)
    return user_ok and pass_ok


def issue_token() -> str:
    _purge_expired()
    token = secrets.token_urlsafe(48)
    _tokens[token] = datetime.now(timezone.utc) + timedelta(hours=cfg.TOKEN_TTL_HOURS)
    return token


def revoke_token(token: str) -> None:
    _tokens.pop(token, None)


def _purge_expired() -> None:
    now = datetime.now(timezone.utc)
    for token, expiry in list(_tokens.items()):
        if expiry <= now:
            _tokens.pop(token, None)


def token_valid(token: str) -> bool:
    expiry = _tokens.get(token)
    if expiry is None:
        return False
    if expiry <= datetime.now(timezone.utc):
        _tokens.pop(token, None)
        return False
    return True


async def require_admin(authorization: str = Header(default="")) -> str:
    """FastAPI dependency: require `Authorization: Bearer <token>`."""
    scheme, _, token = authorization.partition(" ")
    if scheme.lower() != "bearer" or not token or not token_valid(token):
        raise HTTPException(status_code=401, detail="Admin authentication required.")
    return token
