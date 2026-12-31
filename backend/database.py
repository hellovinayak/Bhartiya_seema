from __future__ import annotations
# ──────────────────────────────────────────────────────────────────────────────
# backend/database.py
# Alert storage.
#   • SQLite (local file) is always the source of truth, so alerts are kept
#     even when no cloud database is configured or reachable.
#   • Supabase, when configured, receives a best-effort copy of each alert.
# ──────────────────────────────────────────────────────────────────────────────
import os
import sqlite3
import threading
from datetime import datetime, timezone
from typing import Any, Optional

from config import cfg

# ── Optional Supabase mirror ──────────────────────────────────────────────────
supabase = None
try:
    from supabase import create_client
    if cfg.SUPABASE_URL and cfg.SUPABASE_KEY:
        supabase = create_client(cfg.SUPABASE_URL, cfg.SUPABASE_KEY)
        print("✅ Supabase mirror configured.")
    else:
        print("ℹ️  Supabase not configured — using local SQLite store only.")
except Exception as exc:  # ImportError or bad config
    print(f"⚠️  Supabase unavailable ({exc}) — using local SQLite store only.")
    supabase = None


_SCHEMA = """
CREATE TABLE IF NOT EXISTS alerts (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    title           TEXT NOT NULL,
    description     TEXT NOT NULL,
    priority        TEXT NOT NULL,
    detected_class  TEXT NOT NULL,
    detected_count  INTEGER NOT NULL DEFAULT 1,
    confidence      REAL NOT NULL,
    frame_filename  TEXT,
    email_sent      INTEGER NOT NULL DEFAULT 0,
    lat             REAL,
    lng             REAL,
    source          TEXT NOT NULL DEFAULT 'yolo',
    timestamp       TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_alerts_timestamp ON alerts(timestamp DESC);
"""


class AlertDB:
    """Store and read detection alerts."""

    TABLE = "alerts"

    def __init__(self, path: str) -> None:
        self._lock = threading.Lock()
        self._conn = sqlite3.connect(path, check_same_thread=False)
        self._conn.row_factory = sqlite3.Row
        with self._lock:
            self._conn.executescript(_SCHEMA)
            self._conn.commit()

    # ── Write ──────────────────────────────────────────────────────────────────

    def insert_alert(
        self,
        obj_name:    str,
        confidence:  float,
        frame_path:  Optional[str] = None,
        location:    Optional[dict] = None,
        count:       int = 1,
        source:      str = "yolo",
    ) -> dict:
        """Insert a new alert and return the stored record."""
        filename = os.path.basename(frame_path) if frame_path else None
        payload: dict[str, Any] = {
            "title":          "Tactical AI Detection" if source == "yolo" else "Manual Tactical Report",
            "description":    (
                f"Live Detection: {count} × {obj_name} spotted with "
                f"{confidence:.0%} confidence in restricted zone."
            ),
            "priority":       "critical" if obj_name == "person" else "high",
            "detected_class": obj_name,
            "detected_count": count,
            "confidence":     round(confidence * 100, 1),
            "frame_filename": filename,
            "email_sent":     0,
            "lat":            location.get("lat") if location else None,
            "lng":            location.get("lng") if location else None,
            "source":         source,
            "timestamp":      datetime.now(timezone.utc).isoformat(),
        }

        cols = ", ".join(payload)
        marks = ", ".join("?" for _ in payload)
        with self._lock:
            cur = self._conn.execute(
                f"INSERT INTO {self.TABLE} ({cols}) VALUES ({marks})",
                tuple(payload.values()),
            )
            self._conn.commit()
            payload["id"] = cur.lastrowid

        record = self._to_public(payload)
        self._mirror(payload)
        return record

    def mark_email_sent(self, alert_id: int, sent: bool) -> None:
        with self._lock:
            self._conn.execute(
                f"UPDATE {self.TABLE} SET email_sent = ? WHERE id = ?",
                (1 if sent else 0, alert_id),
            )
            self._conn.commit()

    # ── Read ───────────────────────────────────────────────────────────────────

    def get_alerts(self, limit: int = 50) -> list[dict]:
        """Most recent `limit` alerts, newest first."""
        with self._lock:
            rows = self._conn.execute(
                f"SELECT * FROM {self.TABLE} ORDER BY timestamp DESC LIMIT ?",
                (limit,),
            ).fetchall()
        return [self._to_public(dict(row)) for row in rows]

    # ── Helpers ────────────────────────────────────────────────────────────────

    @staticmethod
    def _to_public(row: dict) -> dict:
        out = dict(row)
        out["email_sent"] = bool(out.get("email_sent"))
        out["frame_url"] = f"/frames/{out['frame_filename']}" if out.get("frame_filename") else None
        return out

    @staticmethod
    def _mirror(payload: dict) -> None:
        if supabase is None:
            return
        data = {k: v for k, v in payload.items() if k not in ("id", "source")}
        data["email_sent"] = bool(data["email_sent"])
        try:
            supabase.table("alerts").insert(data).execute()
        except Exception as exc:
            print(f"⚠️  Supabase mirror failed (alert kept locally): {exc}")


# Singleton used throughout the app
alert_db = AlertDB(cfg.DB_PATH)
