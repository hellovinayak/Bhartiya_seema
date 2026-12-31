from __future__ import annotations
# ──────────────────────────────────────────────────────────────────────────────
# backend/detector.py
# YOLOv8 object detection engine.
# Loads the model once at startup, processes JPEG/PNG image bytes, draws
# colour-coded bounding boxes on an annotated copy, and returns structured
# detection results. Saving frames is left to the caller, so frames are only
# written to disk when an alert actually fires.
# ──────────────────────────────────────────────────────────────────────────────
import os
import threading
import time
from collections import OrderedDict
from datetime import datetime, timedelta
from typing import Optional

import cv2
import numpy as np
from ultralytics import YOLO

from config import cfg

# ── Per-class bounding-box colours  (BGR) ─────────────────────────────────────
CLASS_COLORS: dict[str, tuple[int, int, int]] = {
    "person":     (0,   230, 118),   # green
    "car":        (66,  133, 244),   # blue
    "truck":      (66,  133, 244),   # blue
    "bus":        (66,  133, 244),   # blue
    "motorcycle": (255, 152,   0),   # orange
    "bird":       (255, 235,  59),   # yellow
    "cat":        (156,  39, 176),
    "dog":        (156,  39, 176),
    "horse":      (156,  39, 176),
    "cow":        (156,  39, 176),
    "elephant":   (156,  39, 176),
    "bear":       (239,  83,  80),   # red-ish
    "_default":   (100, 100, 255),
}

AVAILABLE_MODELS = ["yolov8n.pt", "yolov8s.pt", "yolov8m.pt", "yolov8l.pt"]

# Each camera stream gets its own tracker state (a model instance holds it).
MAX_STREAMS = 4
STREAM_IDLE_SECS = 120  # tracker is reset after this long without frames


class ObjectDetector:
    """
    Wraps a YOLOv8 model and exposes a single `detect()` method.
    Thread-safe for concurrent requests and dynamic model switching.
    """

    def __init__(self) -> None:
        self.lock = threading.Lock()
        self.model_name = cfg.YOLO_MODEL
        self.min_confidence = cfg.MIN_CONFIDENCE
        self.alert_classes: set[str] = set(cfg.ALERT_CLASSES)
        self.model = self._load_model_weights(self.model_name)
        self.tracking = cfg.TRACKING
        # stream key -> {"model", "lock", "last"}
        self._streams: "OrderedDict[str, dict]" = OrderedDict()
        self._streams_lock = threading.Lock()

    @staticmethod
    def _model_path(model_name: str) -> str:
        """Local weights file if present (backend/ or project root), else the bare name."""
        here = os.path.dirname(__file__)
        for candidate in (os.path.join(here, model_name), os.path.join(here, "..", model_name)):
            if os.path.exists(candidate):
                return candidate
        return model_name  # Ultralytics will download it

    def _load_model_weights(self, model_name: str):
        path = self._model_path(model_name)
        model = YOLO(path)
        print(f"✅ YOLOv8 model loaded: {path}")
        return model

    def update_settings(
        self,
        model_name: Optional[str] = None,
        min_confidence: Optional[float] = None,
        alert_classes: Optional[list[str]] = None,
    ) -> dict:
        """
        Update model size, confidence threshold or alert classes.
        A new model is loaded *before* taking the lock so detection keeps
        running on the old model while weights download/load.
        """
        new_model = None
        if model_name and model_name != self.model_name:
            print(f"🔄 Model switch requested: {self.model_name} -> {model_name}")
            new_model = self._load_model_weights(model_name)

        with self.lock:
            if new_model is not None:
                self.model = new_model
                self.model_name = model_name  # type: ignore[assignment]
                self.reset_streams()  # trackers must use the new model
            if min_confidence is not None:
                self.min_confidence = min_confidence
            if alert_classes is not None:
                self.alert_classes = set(alert_classes)
            return self.settings(reloaded=new_model is not None)

    def settings(self, reloaded: bool = False) -> dict:
        return {
            "model_name": self.model_name,
            "min_confidence": self.min_confidence,
            "alert_classes": sorted(self.alert_classes),
            "reloaded": reloaded,
        }

    # ── Tracking streams ───────────────────────────────────────────────────────

    def reset_streams(self, key: Optional[str] = None) -> None:
        """Forget tracker state for one stream, or all of them."""
        with self._streams_lock:
            if key is None:
                self._streams.clear()
            else:
                self._streams.pop(key, None)

    def _stream(self, key: str) -> dict:
        now = time.monotonic()
        with self._streams_lock:
            entry = self._streams.get(key)
            if entry and now - entry["last"] > STREAM_IDLE_SECS:
                entry = None  # stale: start a fresh tracker
            if entry is None:
                entry = {"model": YOLO(self._model_path(self.model_name)), "lock": threading.Lock(), "last": now}
                self._streams[key] = entry
                while len(self._streams) > MAX_STREAMS:
                    self._streams.popitem(last=False)
            entry["last"] = now
            self._streams.move_to_end(key)
            return entry

    def class_names(self) -> list[str]:
        return sorted(dict(self.model.names).values())

    # ── Public API ─────────────────────────────────────────────────────────────

    def detect(self, image_bytes: bytes, stream_key: Optional[str] = None) -> dict:
        """
        Run YOLOv8 inference on raw image bytes. Blocking — call from a worker
        thread, not the event loop.

        Returns
        -------
        {
          "predictions": [ {class, score, bbox, is_alert, track_id} ],
          "counts":      { class_name: count },
          "alert_triggered": bool,
          "annotated":   numpy image (BGR) with boxes drawn,
        }
        """
        img = self._decode(image_bytes)
        if img is None:
            return {"error": "Could not decode image"}

        with self.lock:
            class_names = dict(self.model.names)
            min_conf = self.min_confidence
            alert_classes = set(self.alert_classes)

        if stream_key and self.tracking:
            entry = self._stream(stream_key)
            with entry["lock"]:
                results = entry["model"].track(
                    img, persist=True, tracker="bytetrack.yaml", conf=min_conf, verbose=False
                )
        else:
            with self.lock:
                results = list(self.model(img, stream=True, verbose=False))

        annotated = img.copy()
        predictions: list[dict] = []
        counts: dict[str, int] = {}
        alert_triggered = False

        for result in results:
            ids = result.boxes.id.int().tolist() if getattr(result.boxes, "id", None) is not None else None
            for index, box in enumerate(result.boxes):
                conf = float(box.conf[0])
                if conf < min_conf:
                    continue

                name = class_names.get(int(box.cls[0]), "unknown")
                x1, y1, x2, y2 = [int(v) for v in box.xyxy[0].tolist()]
                is_alert = name in alert_classes

                predictions.append({
                    "class":    name,
                    "score":    round(conf, 4),
                    "bbox":     [x1, y1, x2 - x1, y2 - y1],
                    "is_alert": is_alert,
                    "track_id": ids[index] if ids else None,
                })
                counts[name] = counts.get(name, 0) + 1
                alert_triggered = alert_triggered or is_alert
                self._draw_box(annotated, name, conf, x1, y1, x2, y2, ids[index] if ids else None)

        return {
            "predictions":     predictions,
            "counts":          counts,
            "alert_triggered": alert_triggered,
            "annotated":       annotated,
        }

    # ── Frame storage ──────────────────────────────────────────────────────────

    @staticmethod
    def save_frame(img) -> str:
        """Save an annotated frame to the captured_frames directory."""
        ts       = datetime.now().strftime("%Y%m%d_%H%M%S_%f")
        filename = f"alert_{ts}.jpg"
        path     = os.path.join(cfg.FRAMES_DIR, filename)
        cv2.imwrite(path, img, [cv2.IMWRITE_JPEG_QUALITY, 85])
        print(f"📸 Frame saved: {filename}")
        return path

    @staticmethod
    def cleanup_old_frames(days: int) -> int:
        """Delete saved frames older than `days`. Returns how many were removed."""
        if days <= 0:
            return 0
        cutoff = (datetime.now() - timedelta(days=days)).timestamp()
        removed = 0
        for name in os.listdir(cfg.FRAMES_DIR):
            path = os.path.join(cfg.FRAMES_DIR, name)
            if name.endswith(".jpg") and os.path.getmtime(path) < cutoff:
                try:
                    os.remove(path)
                    removed += 1
                except OSError:
                    pass
        return removed

    # ── Private helpers ────────────────────────────────────────────────────────

    @staticmethod
    def _decode(image_bytes: bytes):
        """Decode JPEG/PNG bytes to an OpenCV BGR image."""
        nparr = np.frombuffer(image_bytes, np.uint8)
        return cv2.imdecode(nparr, cv2.IMREAD_COLOR)

    @staticmethod
    def _draw_box(img, name: str, conf: float, x1: int, y1: int, x2: int, y2: int,
                  track_id: Optional[int] = None) -> None:
        """Draw a labelled bounding box on `img` in-place."""
        color     = CLASS_COLORS.get(name, CLASS_COLORS["_default"])
        label     = f"{name.upper()}{f' #{track_id}' if track_id is not None else ''}  {conf:.0%}"
        font      = cv2.FONT_HERSHEY_SIMPLEX
        scale     = 0.55
        thickness = 2

        cv2.rectangle(img, (x1, y1), (x2, y2), color, thickness)
        (tw, th), _ = cv2.getTextSize(label, font, scale, thickness)
        label_y = y1 - 6 if y1 > th + 6 else y2 + th + 6
        cv2.rectangle(img, (x1, label_y - th - 4), (x1 + tw + 4, label_y + 2), color, -1)
        cv2.putText(img, label, (x1 + 2, label_y), font, scale, (255, 255, 255), thickness)
