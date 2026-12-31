from __future__ import annotations
# ──────────────────────────────────────────────────────────────────────────────
# backend/operations.py
# Shared operational data: incidents and the activity log. Stored in the same
# SQLite file as alerts and accounts so every officer and the admin see the
# same incidents, live.
#
# Incidents are stored as JSON documents (the frontend's BorderIncident shape)
# with a few indexed columns. Only known fields are accepted.
# ──────────────────────────────────────────────────────────────────────────────
import json
import re
import secrets
import sqlite3
import threading
from datetime import datetime, timezone
from typing import Any, Optional

from config import cfg

MAX_DOC_BYTES = 256 * 1024
MAX_UPDATES = 500

INCIDENT_FIELDS = {
    "title", "description", "location", "coordinates", "severity", "priority", "status",
    "type", "objectType", "zone", "aiConfidence", "severityScore", "source", "reportedAt",
    "reportedBy", "assignedTo", "assignedOfficer", "media", "updates", "alertId",
}
SEVERITIES = {"low", "medium", "high", "critical"}
STATUSES = {
    "reported", "investigating", "under-review", "officer-assigned",
    "patrol-dispatched", "resolved", "false-alarm",
}

_SCHEMA = """
CREATE TABLE IF NOT EXISTS incidents (
    id          TEXT PRIMARY KEY,
    data        TEXT NOT NULL,
    status      TEXT NOT NULL,
    reported_at TEXT NOT NULL,
    updated_at  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_incidents_reported ON incidents(reported_at DESC);
CREATE TABLE IF NOT EXISTS activity_log (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    actor_id   TEXT NOT NULL,
    actor_name TEXT NOT NULL,
    action     TEXT NOT NULL,
    target_id  TEXT,
    timestamp  TEXT NOT NULL
);
"""


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


class IncidentError(ValueError):
    pass


def _location(value: Any) -> Optional[dict]:
    if value is None:
        return None
    try:
        lat, lng = float(value["lat"]), float(value["lng"])
    except (TypeError, KeyError, ValueError):
        raise IncidentError("location must be {lat, lng}")
    if not (-90 <= lat <= 90 and -180 <= lng <= 180):
        raise IncidentError("Invalid coordinates.")
    return {"lat": lat, "lng": lng}


_TOKEN_PARAM = re.compile(r"([?&])token=[^&#]*&?")


def _strip_token(url: str) -> str:
    """Never store session tokens inside saved links."""
    cleaned = _TOKEN_PARAM.sub(lambda m: m.group(1), url)
    return cleaned.rstrip("?&")


def _clean_media(items: list) -> list:
    out = []
    for item in items[:20]:
        if isinstance(item, dict) and isinstance(item.get("url"), str):
            url = _strip_token(item["url"])
            # keep only our own frame path for backend frames
            match = re.search(r"/frames/[\w.-]+\.jpg", url)
            out.append({**item, "url": match.group(0) if match else url})
    return out


def clean_incident(data: dict, partial: bool) -> dict:
    """Keep known fields and check the important ones."""
    doc = {k: v for k, v in data.items() if k in INCIDENT_FIELDS}
    if not partial:
        title = str(doc.get("title") or "").strip()
        if not title:
            raise IncidentError("Title is required.")
    if "title" in doc:
        doc["title"] = str(doc["title"]).strip()[:160]
    if "description" in doc:
        doc["description"] = str(doc["description"] or "")[:5000]
    if "severity" in doc and doc["severity"] not in SEVERITIES:
        raise IncidentError("Unknown severity.")
    if "status" in doc and doc["status"] not in STATUSES:
        raise IncidentError("Unknown status.")
    for key in ("location", "coordinates"):
        if key in doc:
            doc[key] = _location(doc[key])
    if "updates" in doc:
        if not isinstance(doc["updates"], list) or len(doc["updates"]) > MAX_UPDATES:
            raise IncidentError("updates must be a list.")
    if "media" in doc:
        if not isinstance(doc["media"], list):
            raise IncidentError("media must be a list.")
        doc["media"] = _clean_media(doc["media"])
    if len(json.dumps(doc)) > MAX_DOC_BYTES:
        raise IncidentError("Incident is too large.")
    return doc


class OperationsStore:
    def __init__(self, path: str) -> None:
        self._lock = threading.Lock()
        self._conn = sqlite3.connect(path, check_same_thread=False)
        self._conn.row_factory = sqlite3.Row
        with self._lock:
            self._conn.executescript(_SCHEMA)
            # Remove session tokens saved in media links by older versions
            for row in self._conn.execute("SELECT id, data FROM incidents WHERE data LIKE '%token=%'").fetchall():
                doc = json.loads(row["data"])
                doc["media"] = _clean_media(doc.get("media") or [])
                self._conn.execute("UPDATE incidents SET data = ? WHERE id = ?", (json.dumps(doc), row["id"]))
            self._conn.commit()

    # Incidents -----------------------------------------------------------------

    @staticmethod
    def _row(row: sqlite3.Row) -> dict:
        return {**json.loads(row["data"]), "id": row["id"], "updatedAt": row["updated_at"]}

    def list_incidents(self, limit: int = 500) -> list[dict]:
        with self._lock:
            rows = self._conn.execute(
                "SELECT * FROM incidents ORDER BY reported_at DESC LIMIT ?", (limit,)
            ).fetchall()
        return [self._row(r) for r in rows]

    def get_incident(self, incident_id: str) -> Optional[dict]:
        with self._lock:
            row = self._conn.execute("SELECT * FROM incidents WHERE id = ?", (incident_id,)).fetchone()
        return self._row(row) if row else None

    def create_incident(self, data: dict, reporter_id: str) -> dict:
        doc = clean_incident(data, partial=False)
        now = _now()
        severity = doc.get("severity") or doc.get("priority") or "medium"
        location = doc.get("location") or doc.get("coordinates")
        doc = {
            "description": "",
            "status": "reported",
            "source": "manual",
            "media": [],
            "updates": [],
            **doc,
            "severity": severity,
            "priority": severity,
            "location": location,
            "coordinates": location,
            "reportedAt": doc.get("reportedAt") or now,
            "reportedBy": doc.get("reportedBy") or reporter_id,
            "createdAt": now,
        }
        incident_id = f"inc_{secrets.token_hex(6)}"
        with self._lock:
            self._conn.execute(
                "INSERT INTO incidents (id, data, status, reported_at, updated_at) VALUES (?, ?, ?, ?, ?)",
                (incident_id, json.dumps(doc), doc["status"], doc["reportedAt"], now),
            )
            self._conn.commit()
        return self.get_incident(incident_id)  # type: ignore[return-value]

    def update_incident(self, incident_id: str, patch: dict) -> Optional[dict]:
        changes = clean_incident(patch, partial=True)
        with self._lock:
            row = self._conn.execute("SELECT * FROM incidents WHERE id = ?", (incident_id,)).fetchone()
            if not row:
                return None
            doc = {**json.loads(row["data"]), **changes}
            if "severity" in changes:
                doc["priority"] = changes["severity"]
            if "location" in changes:
                doc["coordinates"] = changes["location"]
            now = _now()
            self._conn.execute(
                "UPDATE incidents SET data = ?, status = ?, updated_at = ? WHERE id = ?",
                (json.dumps(doc), doc.get("status", "reported"), now, incident_id),
            )
            self._conn.commit()
        return self.get_incident(incident_id)

    def delete_incident(self, incident_id: str) -> bool:
        with self._lock:
            cur = self._conn.execute("DELETE FROM incidents WHERE id = ?", (incident_id,))
            self._conn.commit()
        return cur.rowcount > 0

    # Activity log --------------------------------------------------------------

    def log(self, actor_id: str, actor_name: str, action: str, target_id: Optional[str] = None) -> dict:
        now = _now()
        with self._lock:
            cur = self._conn.execute(
                "INSERT INTO activity_log (actor_id, actor_name, action, target_id, timestamp) VALUES (?, ?, ?, ?, ?)",
                (actor_id, actor_name, action[:200], target_id, now),
            )
            # keep the log bounded
            self._conn.execute(
                "DELETE FROM activity_log WHERE id NOT IN (SELECT id FROM activity_log ORDER BY id DESC LIMIT 1000)"
            )
            self._conn.commit()
            log_id = cur.lastrowid
        return {
            "id": f"log_{log_id}", "actorId": actor_id, "actorName": actor_name,
            "action": action, "targetType": "incident" if target_id else "system",
            "targetId": target_id, "timestamp": now,
        }

    def activity(self, limit: int = 50) -> list[dict]:
        with self._lock:
            rows = self._conn.execute(
                "SELECT * FROM activity_log ORDER BY id DESC LIMIT ?", (limit,)
            ).fetchall()
        return [{
            "id": f"log_{r['id']}", "actorId": r["actor_id"], "actorName": r["actor_name"],
            "action": r["action"], "targetType": "incident" if r["target_id"] else "system",
            "targetId": r["target_id"], "timestamp": r["timestamp"],
        } for r in rows]


operations = OperationsStore(cfg.DB_PATH)
