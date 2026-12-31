from __future__ import annotations
# ──────────────────────────────────────────────────────────────────────────────
# backend/email_service.py
# Async email alert service.
# Sends a formatted alert email with the captured annotated frame attached.
# SMTP calls are dispatched to a thread-pool so they never block the event loop.
# ──────────────────────────────────────────────────────────────────────────────
import asyncio
import os
import smtplib
from datetime import datetime
from email.mime.image import MIMEImage
from email.mime.multipart import MIMEMultipart
from email.mime.text import MIMEText
from typing import Optional
from zoneinfo import ZoneInfo

from config import cfg


class EmailService:
    """Send border-alert emails with an optional captured-frame attachment."""

    @property
    def configured(self) -> bool:
        return bool(cfg.EMAIL_USER and cfg.EMAIL_PASS and cfg.ADMIN_EMAIL)

    async def send_alert(
        self,
        obj_name:   str,
        confidence: float,
        frame_path: Optional[str] = None,
        location:   Optional[dict] = None,
    ) -> bool:
        """Send an alert email. Returns True only if the email was actually sent."""
        if not self.configured:
            print("⚠️  Email not configured (EMAIL_USER / EMAIL_PASS / ADMIN_EMAIL). Skipping alert.")
            return False

        loop = asyncio.get_running_loop()
        return await loop.run_in_executor(
            None, self._send_sync, obj_name, confidence, frame_path, location
        )

    @staticmethod
    def _format_location(location: Optional[dict]) -> str:
        if not location:
            return "Unavailable"
        lat, lng = location["lat"], location["lng"]
        return f"{abs(lat):.5f}° {'N' if lat >= 0 else 'S'}, {abs(lng):.5f}° {'E' if lng >= 0 else 'W'}"

    def _send_sync(
        self,
        obj_name:   str,
        confidence: float,
        frame_path: Optional[str],
        location:   Optional[dict],
    ) -> bool:
        """Blocking SMTP send — called from a thread-pool executor."""
        try:
            msg = MIMEMultipart()
            msg["From"]    = cfg.EMAIL_USER
            msg["To"]      = cfg.ADMIN_EMAIL
            msg["Subject"] = f"🚨 Border Alert: {obj_name} detected"

            try:
                now = datetime.now(ZoneInfo(cfg.TIMEZONE))
            except Exception:
                now = datetime.now().astimezone()

            body = (
                f"Suspicious movement detected near the border.\n\n"
                f"Object detected : {obj_name}\n"
                f"Confidence      : {confidence:.1%}\n"
                f"Time            : {now.strftime('%Y-%m-%d %H:%M:%S %Z')}\n"
                f"GPS Location    : {self._format_location(location)}\n\n"
                f"Please verify immediately.\n\n"
                f"{'—' * 50}\n"
                f"Bhartiya Seema AI Surveillance System 🇮🇳\n"
                f"JAI HIND"
            )
            msg.attach(MIMEText(body, "plain"))

            if frame_path and os.path.exists(frame_path):
                with open(frame_path, "rb") as fh:
                    attachment = MIMEImage(fh.read(), name=os.path.basename(frame_path))
                attachment.add_header(
                    "Content-Disposition", "attachment", filename=os.path.basename(frame_path)
                )
                msg.attach(attachment)

            with smtplib.SMTP(cfg.SMTP_SERVER, cfg.SMTP_PORT, timeout=15) as server:
                server.starttls()
                server.login(cfg.EMAIL_USER, cfg.EMAIL_PASS)
                server.sendmail(cfg.EMAIL_USER, cfg.ADMIN_EMAIL, msg.as_string())

            print(f"✅ Alert email sent → {cfg.ADMIN_EMAIL}  [{obj_name}  {confidence:.0%}]")
            return True

        except Exception as exc:
            print(f"❌ Email send failed: {exc}")
            return False
