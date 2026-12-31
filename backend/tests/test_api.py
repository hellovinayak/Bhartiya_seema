"""
Backend API tests.  Run from the project root:
    venv/bin/python -m pytest backend/tests -q
Email and Supabase are disabled; a temporary SQLite DB is used.
"""
import glob
import os
import sys
import tempfile

import cv2
import numpy as np
import pytest

HERE = os.path.dirname(os.path.abspath(__file__))
BACKEND = os.path.dirname(HERE)
sys.path.insert(0, BACKEND)

_tmp = tempfile.mkdtemp()
os.environ.update({
    "ALERTS_DB_PATH": os.path.join(_tmp, "alerts.db"),
    "EMAIL_USER": "", "EMAIL_PASS": "",
    "VITE_SUPABASE_URL": "", "VITE_SUPABASE_ANON_KEY": "", "SUPABASE_SERVICE_ROLE_KEY": "",
    "ADMIN_USERNAME": "admin",
    "FRAME_RETENTION_DAYS": "0",
})
from config import cfg  # noqa: E402
from auth import hash_password  # noqa: E402
cfg.ADMIN_PASSWORD_HASH = hash_password("test-password", iterations=1000)

from fastapi.testclient import TestClient  # noqa: E402
import main  # noqa: E402

client = TestClient(main.app)


def _blank_jpeg() -> bytes:
    ok, buf = cv2.imencode(".jpg", np.zeros((240, 320, 3), np.uint8))
    return buf.tobytes()


def _token() -> str:
    r = client.post("/login", json={"username": "admin", "password": "test-password"})
    assert r.status_code == 200
    return r.json()["token"]


def test_health():
    r = client.get("/health")
    assert r.status_code == 200
    assert r.json()["model"] == "loaded"


def test_login_rejects_wrong_password():
    r = client.post("/login", json={"username": "admin", "password": "admin7G"})
    assert r.status_code == 401


def test_settings_post_requires_admin():
    assert client.post("/settings", json={"min_confidence": 0.5}).status_code == 401
    bad = client.post("/settings", json={"min_confidence": 0.5},
                      headers={"Authorization": "Bearer nope"})
    assert bad.status_code == 401


def test_settings_post_with_token():
    t = _token()
    r = client.post("/settings", json={"min_confidence": 0.45},
                    headers={"Authorization": f"Bearer {t}"})
    assert r.status_code == 200
    assert r.json()["settings"]["min_confidence"] == 0.45
    r = client.post("/settings", json={"min_confidence": 2},
                    headers={"Authorization": f"Bearer {t}"})
    assert r.status_code == 422


def test_logout_revokes_token():
    t = _token()
    h = {"Authorization": f"Bearer {t}"}
    assert client.post("/logout", headers=h).status_code == 200
    assert client.post("/settings", json={"min_confidence": 0.4}, headers=h).status_code == 401


def test_detect_blank_frame_no_alert():
    before = len(os.listdir(main.cfg.FRAMES_DIR))
    r = client.post("/detect", files={"file": ("f.jpg", _blank_jpeg(), "image/jpeg")})
    assert r.status_code == 200
    body = r.json()
    assert body["alert_sent"] is False and body["frame_url"] is None
    assert len(os.listdir(main.cfg.FRAMES_DIR)) == before  # nothing saved


def test_detect_rejects_bad_image_and_oversize():
    r = client.post("/detect", files={"file": ("f.jpg", b"not an image", "image/jpeg")})
    assert r.status_code == 400
    big = b"0" * int(main.cfg.MAX_UPLOAD_MB * 1024 * 1024 + 10)
    r = client.post("/detect", files={"file": ("f.jpg", big, "image/jpeg")})
    assert r.status_code == 413


def test_detect_zero_coordinates_accepted():
    r = client.post("/detect?lat=0&lng=0", files={"file": ("f.jpg", _blank_jpeg(), "image/jpeg")})
    assert r.status_code == 200


@pytest.mark.skipif(not glob.glob(os.path.join(BACKEND, "captured_frames", "*.jpg")),
                    reason="no sample frames")
def test_detect_real_frame_alert_and_cooldown():
    client.post("/start-detection")
    sample = sorted(glob.glob(os.path.join(BACKEND, "captured_frames", "*.jpg")))[0]
    data = open(sample, "rb").read()
    r1 = client.post("/detect", files={"file": ("f.jpg", data, "image/jpeg")}).json()
    if not r1["alert_triggered"]:
        pytest.skip("sample frame has no alert class")
    assert r1["alert_sent"] and r1["frame_url"]
    saved = os.path.join(main.cfg.FRAMES_DIR, os.path.basename(r1["frame_url"]))
    assert os.path.exists(saved)
    # Same frame again inside the cooldown: no new alert, no new file
    r2 = client.post("/detect", files={"file": ("f.jpg", data, "image/jpeg")}).json()
    assert r2["alert_sent"] is False and r2["frame_url"] is None
    alerts = client.get("/alerts").json()["alerts"]
    assert alerts and alerts[0]["email_sent"] is False
    os.remove(saved)


def test_report_validation():
    assert client.post("/reports", json={"counts": {}}).status_code == 400
    r = client.post("/reports", json={"counts": {"person": 2}, "lat": 32.9, "lng": 75.1})
    assert r.status_code == 200
    assert r.json()["alerts"][0]["source"] == "manual"
