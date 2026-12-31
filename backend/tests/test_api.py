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


_officer = {}


def _admin_headers() -> dict:
    return {"Authorization": f"Bearer {_token()}"}


def _user_id(email: str) -> str:
    users = client.get("/admin/users", headers=_admin_headers()).json()["users"]
    return next(u["id"] for u in users if u["email"] == email)


def _approve(email: str) -> None:
    r = client.patch(f"/admin/users/{_user_id(email)}", json={"status": "active"}, headers=_admin_headers())
    assert r.status_code == 200, r.text


def _register_and_login(name: str, email: str, password: str, **extra) -> dict:
    """Sign up (pending), approve as admin, sign in. Returns auth headers."""
    r = client.post("/auth/register", json={"name": name, "email": email, "password": password, **extra})
    assert r.status_code == 200 and r.json()["status"] == "pending", r.text
    _approve(email)
    login = client.post("/auth/login", json={"email": email, "password": password})
    assert login.status_code == 200, login.text
    return {"Authorization": f"Bearer {login.json()['token']}"}


def _user_headers() -> dict:
    """Session for a test officer account (created once)."""
    if "headers" not in _officer:
        _officer["headers"] = _register_and_login("Test Officer", "officer@test.in", "officer-pass")
    return _officer["headers"]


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
    r = client.post("/detect", headers=_user_headers(), files={"file": ("f.jpg", _blank_jpeg(), "image/jpeg")})
    assert r.status_code == 200
    body = r.json()
    assert body["alert_sent"] is False and body["frame_url"] is None
    assert len(os.listdir(main.cfg.FRAMES_DIR)) == before  # nothing saved


def test_detect_rejects_bad_image_and_oversize():
    r = client.post("/detect", headers=_user_headers(), files={"file": ("f.jpg", b"not an image", "image/jpeg")})
    assert r.status_code == 400
    big = b"0" * int(main.cfg.MAX_UPLOAD_MB * 1024 * 1024 + 10)
    r = client.post("/detect", headers=_user_headers(), files={"file": ("f.jpg", big, "image/jpeg")})
    assert r.status_code == 413


def test_detect_zero_coordinates_accepted():
    r = client.post("/detect?lat=0&lng=0", headers=_user_headers(), files={"file": ("f.jpg", _blank_jpeg(), "image/jpeg")})
    assert r.status_code == 200


@pytest.mark.skipif(not glob.glob(os.path.join(BACKEND, "captured_frames", "*.jpg")),
                    reason="no sample frames")
def test_detect_real_frame_alert_and_cooldown():
    client.post("/start-detection", headers=_user_headers())
    sample = sorted(glob.glob(os.path.join(BACKEND, "captured_frames", "*.jpg")))[0]
    data = open(sample, "rb").read()
    r1 = client.post("/detect", headers=_user_headers(), files={"file": ("f.jpg", data, "image/jpeg")}).json()
    if not r1["alert_triggered"]:
        pytest.skip("sample frame has no alert class")
    assert r1["alert_sent"] and r1["frame_url"]
    saved = os.path.join(main.cfg.FRAMES_DIR, os.path.basename(r1["frame_url"]))
    assert os.path.exists(saved)
    # Same frame again inside the cooldown: no new alert, no new file
    r2 = client.post("/detect", headers=_user_headers(), files={"file": ("f.jpg", data, "image/jpeg")}).json()
    assert r2["alert_sent"] is False and r2["frame_url"] is None
    alerts = client.get("/alerts", headers=_user_headers()).json()["alerts"]
    assert alerts and alerts[0]["email_sent"] is False
    os.remove(saved)


def test_report_validation():
    assert client.post("/reports", headers=_user_headers(), json={"counts": {}}).status_code == 400
    r = client.post("/reports", headers=_user_headers(), json={"counts": {"person": 2}, "lat": 32.9, "lng": 75.1})
    assert r.status_code == 200
    assert r.json()["alerts"][0]["source"] == "manual"


# ── Accounts & sessions ───────────────────────────────────────────────────────

def test_protected_endpoints_require_login():
    assert client.get("/alerts").status_code == 401
    assert client.get("/stats").status_code == 401
    assert client.post("/reports", json={"counts": {"person": 1}}).status_code == 401
    assert client.post("/detect", files={"file": ("f.jpg", _blank_jpeg(), "image/jpeg")}).status_code == 401
    assert client.get("/frames/whatever.jpg").status_code == 401


def test_register_login_me_logout():
    r = client.post("/auth/register", json={
        "name": "Asha Verma", "email": "Asha@Test.in", "password": "longpassword", "rank": "Captain",
    })
    assert r.status_code == 200 and r.json()["status"] == "pending" and "token" not in r.json()

    # cannot sign in until approved
    pending = client.post("/auth/login", json={"email": "asha@test.in", "password": "longpassword"})
    assert pending.status_code == 403 and "approval" in pending.json()["detail"]
    _approve("asha@test.in")

    dup = client.post("/auth/register", json={"name": "Dup", "email": "asha@test.in", "password": "longpassword"})
    assert dup.status_code == 409

    assert client.post("/auth/login", json={"email": "asha@test.in", "password": "wrong-pass"}).status_code == 401
    login = client.post("/auth/login", json={"email": "ASHA@test.in", "password": "longpassword"})
    assert login.status_code == 200
    h = {"Authorization": f"Bearer {login.json()['token']}"}

    me = client.get("/auth/me", headers=h)
    assert me.status_code == 200 and me.json()["user"]["rank"] == "Captain"
    # an officer is not an admin
    assert client.post("/settings", json={"min_confidence": 0.5}, headers=h).status_code == 401

    assert client.post("/auth/logout", headers=h).status_code == 200
    assert client.get("/auth/me", headers=h).status_code == 401


def test_register_validation():
    assert client.post("/auth/register", json={"name": "X Y", "email": "bad", "password": "longpassword"}).status_code == 400
    assert client.post("/auth/register", json={"name": "X Y", "email": "a@b.in", "password": "short"}).status_code == 422


def test_admin_via_auth_login_and_token_query_param():
    r = client.post("/auth/login", json={"email": "admin", "password": "test-password"})
    assert r.status_code == 200 and r.json()["role"] == "admin"
    token = r.json()["token"]
    assert client.get(f"/alerts?token={token}").status_code == 200
    assert client.get("/auth/me", headers={"Authorization": f"Bearer {token}"}).json()["role"] == "admin"


def test_sessions_survive_restart():
    import auth as auth_module
    h = _user_headers()
    # A fresh store on the same DB file sees the same session
    store = auth_module.AccountStore(main.cfg.DB_PATH)
    assert store.get_session(h["Authorization"].split()[1]) is not None


# ── Tracking ──────────────────────────────────────────────────────────────────

BUS = os.path.join(os.path.dirname(os.path.dirname(cv2.__file__)), "ultralytics", "assets", "bus.jpg")


@pytest.mark.skipif(not os.path.exists(BUS), reason="ultralytics sample image missing")
def test_tracking_counts_each_object_once():
    h = _user_headers()
    client.post("/start-detection", headers=h)
    data = open(BUS, "rb").read()
    first = client.post("/detect", headers=h, files={"file": ("f.jpg", data, "image/jpeg")}).json()
    people = first["counts"].get("person", 0)
    assert people >= 2
    assert all(p["track_id"] is not None for p in first["predictions"])
    assert first["alert_sent"]  # new people → alert
    for _ in range(3):
        again = client.post("/detect", headers=h, files={"file": ("f.jpg", data, "image/jpeg")}).json()
    assert again["new_tracks"] == {} and again["alert_sent"] is False
    stats = client.get("/stats", headers=h).json()
    assert stats["total_people"] == people  # not people × 4
    for frame in glob.glob(os.path.join(main.cfg.FRAMES_DIR, "*.jpg")):
        if frame.endswith(os.path.basename(first["frame_url"] or "none")):
            os.remove(frame)


# ── Incidents (shared) ────────────────────────────────────────────────────────

def test_incident_crud_and_live_broadcast():
    h = _user_headers()
    token = h["Authorization"].split()[1]
    assert client.post("/incidents", headers=h, json={"description": "no title"}).status_code == 400
    assert client.post("/incidents", headers=h, json={"title": "X", "severity": "extreme"}).status_code == 400

    with client.websocket_connect(f"/ws?token={token}") as ws:
        r = client.post("/incidents", headers=h, json={
            "title": "Fence cut", "severity": "high", "location": {"lat": 32.9, "lng": 75.1}, "evil": "ignored",
            "media": [{"id": "m1", "type": "image", "url": "http://127.0.0.1:8000/frames/alert_1.jpg?token=SECRET", "timestamp": "t"}],
        })
        assert r.status_code == 200
        incident = r.json()["incident"]
        assert incident["media"][0]["url"] == "/frames/alert_1.jpg"  # token never stored
        assert incident["reportedBy"].startswith("u") and "evil" not in incident
        event = ws.receive_json()
        assert event["type"] == "incident" and event["incident"]["id"] == incident["id"]

    # another officer sees it
    other = _register_and_login("Ravi Kumar", "ravi@test.in", "ravi-password")
    ids = [i["id"] for i in client.get("/incidents", headers=other).json()["incidents"]]
    assert incident["id"] in ids

    upd = client.patch(f"/incidents/{incident['id']}", headers=other, json={"status": "resolved"})
    assert upd.status_code == 200 and upd.json()["incident"]["status"] == "resolved"
    actions = [a["action"] for a in client.get("/activity", headers=h).json()["activity"]]
    assert any("resolved" in a for a in actions)

    # officers cannot delete; admin can
    assert client.delete(f"/incidents/{incident['id']}", headers=h).status_code == 403
    assert client.delete(f"/incidents/{incident['id']}", headers=_admin_headers()).status_code == 200
    assert client.patch(f"/incidents/{incident['id']}", headers=h, json={"status": "resolved"}).status_code == 404


def test_officer_location_shared():
    h = _user_headers()
    assert client.put("/me/location", headers=h, json={"lat": 95, "lng": 0}).status_code == 422
    r = client.put("/me/location", headers=h, json={"lat": 33.01, "lng": 74.95})
    assert r.status_code == 200 and r.json()["officer"]["online"] is True
    officers = client.get("/officers", headers=_admin_headers()).json()["officers"]
    me = next(o for o in officers if o["email"] == "officer@test.in")
    assert me["location"] == {"lat": 33.01, "lng": 74.95}


# ── Admin user management ─────────────────────────────────────────────────────

def test_admin_user_management():
    h = _register_and_login("Meera Singh", "meera@test.in", "meera-password")
    uid = _user_id("meera@test.in")
    # only the admin can manage users
    assert client.get("/admin/users", headers=h).status_code == 401

    # disable → existing session stops working, login refused
    assert client.patch(f"/admin/users/{uid}", headers=_admin_headers(), json={"status": "disabled"}).status_code == 200
    assert client.get("/auth/me", headers=h).status_code == 401
    assert client.post("/auth/login", json={"email": "meera@test.in", "password": "meera-password"}).status_code == 403

    # enable + make commander
    client.patch(f"/admin/users/{uid}", headers=_admin_headers(), json={"status": "active", "role": "commander"})
    assert client.patch(f"/admin/users/{uid}", headers=_admin_headers(), json={"role": "admin"}).status_code == 422

    # reset password → temporary password works, old one does not
    temp = client.post(f"/admin/users/{uid}/reset-password", headers=_admin_headers()).json()["temporary_password"]
    assert client.post("/auth/login", json={"email": "meera@test.in", "password": "meera-password"}).status_code == 401
    login = client.post("/auth/login", json={"email": "meera@test.in", "password": temp})
    assert login.status_code == 200 and login.json()["role"] == "commander"


def test_change_password():
    h = _register_and_login("Kabir Das", "kabir@test.in", "kabir-password")
    bad = client.post("/auth/password", headers=h, json={"current_password": "wrong", "new_password": "new-password-1"})
    assert bad.status_code == 400
    ok = client.post("/auth/password", headers=h, json={"current_password": "kabir-password", "new_password": "new-password-1"})
    assert ok.status_code == 200
    assert client.get("/auth/me", headers=h).status_code == 200  # this device stays signed in
    assert client.post("/auth/login", json={"email": "kabir@test.in", "password": "new-password-1"}).status_code == 200


def test_update_own_profile():
    h = _user_headers()
    assert client.patch("/auth/me", headers=h, json={"lat": 30}).status_code == 400
    r = client.patch("/auth/me", headers=h, json={"rank": "Major", "unit": " 4 Sikh ", "lat": 32.5, "lng": 75.0})
    assert r.status_code == 200
    me = client.get("/auth/me", headers=h).json()["user"]
    assert me["rank"] == "Major" and me["unit"] == "4 Sikh" and me["location"]["lat"] == 32.5
