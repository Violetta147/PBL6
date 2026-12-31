"""Regression tests for comparison real-video background export and API isolation."""
from __future__ import annotations

import os
from pathlib import Path
import tempfile
import threading
import time
import unittest
from unittest import mock

import cv2
from fastapi.testclient import TestClient
import numpy as np

from deployment.m2.comparison_video import ComparisonVideoRecorder
from deployment.m2.pipeline import LiveSessionManager
from deployment.m2.server import create_app


def _make_bgr(i: int, width: int = 160, height: int = 120) -> np.ndarray:
    frame = np.zeros((height, width, 3), dtype=np.uint8)
    frame[:, :, 0] = (i * 17) % 256
    frame[:, :, 1] = (i * 31) % 256
    frame[:, :, 2] = 120
    return frame


class _FakeCapture:
    def __init__(self, frames: list[np.ndarray], delay: float = 0.01) -> None:
        self._frames = list(frames)
        self._idx = 0
        self._delay = delay
        self._opened = True

    def isOpened(self) -> bool:
        return self._opened

    def set(self, *_args) -> bool:
        return True

    def get(self, prop: int) -> float:
        if prop == cv2.CAP_PROP_FPS:
            return 25.0
        if prop == cv2.CAP_PROP_POS_MSEC:
            return self._idx * 40.0
        return 0.0

    def read(self):
        if self._idx >= len(self._frames):
            return False, None
        frame = self._frames[self._idx]
        self._idx += 1
        time.sleep(self._delay)
        return True, frame

    def release(self) -> None:
        self._opened = False


class ComparisonVideoRecorderTests(unittest.TestCase):
    def test_exports_cfr_video_prunes_old_and_enforces_ram_cap(self):
        with tempfile.TemporaryDirectory() as tmp:
            out_dir = Path(tmp)
            stale = out_dir / "old-session.mp4"
            stale.write_bytes(b"stale")

            rec = ComparisonVideoRecorder(out_dir, "sess-1", fps=25.0)
            for i, ts in enumerate((0.0, 0.04, 0.12, 0.24, 0.40)):
                rec.offer(ts, _make_bgr(i))
            rec.close()
            result = rec.finish()

            self.assertEqual(result["status"], "ready")
            self.assertIn(result["media_type"], ("video/mp4", "video/webm"))
            self.assertEqual(result["frames"], 11)
            self.assertAlmostEqual(result["duration"], 0.44, places=1)
            self.assertFalse(stale.exists())

            video_path = Path(result["path"])
            self.assertTrue(video_path.is_file())
            cap = cv2.VideoCapture(str(video_path))
            try:
                count = 0
                while cap.read()[0]:
                    count += 1
            finally:
                cap.release()
            self.assertGreaterEqual(count, 10)

            capped = ComparisonVideoRecorder(out_dir, "sess-cap", fps=25.0, max_bytes=200)
            capped.offer(0.0, _make_bgr(0))
            capped.offer(0.04, _make_bgr(1))
            capped_res = capped.finish()
            self.assertEqual(capped_res["status"], "error")
            self.assertIn("RAM limit", capped_res["error"])


class ComparisonVideoEndpointTests(unittest.TestCase):
    def test_stop_returns_pending_immediately_then_serves_video_and_sanitizes_ws(self):
        with tempfile.TemporaryDirectory() as tmp:
            frames = [_make_bgr(i) for i in range(12)]

            def fake_pose(_frame, _session):
                return [[0.0, 0.0, 0.0]] * 8, [0.0] * 8

            def fake_clf(_frames, _ts, **_kwargs):
                return {"top1_label": "Dài", "top1_id": 95, "confidence": 0.99, "low_confidence": False, "top5": []}

            export_started = threading.Event()
            release_export = threading.Event()
            original_finish = ComparisonVideoRecorder.finish

            def slow_finish(self):
                export_started.set()
                release_export.wait(timeout=5.0)
                return original_finish(self)

            app = create_app(classifier_fn=fake_clf, pose_provider=fake_pose, preload_model=False)
            manager = app.state.manager
            manager._comparison_video_dir = Path(tmp)
            try:
                with (
                    mock.patch.object(manager, "_open_capture", side_effect=lambda *_a: _FakeCapture(frames)),
                    mock.patch.object(ComparisonVideoRecorder, "finish", slow_finish),
                    TestClient(app) as client,
                ):
                    started = client.post("/api/comparison/start?camera_index=0")
                    self.assertEqual(started.status_code, 200, started.text)
                    sid = started.json()["session_id"]
                    time.sleep(0.08)

                    with client.websocket_connect("/ws/live") as ws:
                        snap = ws.receive_json()["snapshot"]
                        self.assertIsNone(snap["comparison_video"])

                    t0 = time.monotonic()
                    stopped = client.post(f"/api/comparison/stop?session_id={sid}")
                    elapsed = time.monotonic() - t0
                    self.assertEqual(stopped.status_code, 200, stopped.text)
                    self.assertLess(elapsed, 2.0)

                    stop_body = stopped.json()
                    self.assertFalse(stop_body["running"])
                    self.assertFalse(stop_body["draining"])
                    cv_info = stop_body["comparison_video"]
                    self.assertEqual(cv_info["status"], "pending")
                    self.assertEqual(cv_info["session_id"], sid)
                    self.assertNotIn("path", cv_info)

                    self.assertTrue(export_started.wait(timeout=3.0))
                    release_export.set()

                    ready = None
                    deadline = time.monotonic() + 10.0
                    while time.monotonic() < deadline:
                        state = client.get("/api/state").json()
                        if state["comparison_video"] and state["comparison_video"]["status"] != "pending":
                            ready = state["comparison_video"]
                            break
                        time.sleep(0.05)
                    self.assertIsNotNone(ready)
                    self.assertEqual(ready["status"], "ready")
                    self.assertNotIn("path", ready)
                    self.assertEqual(ready["url"], f"/api/comparison/video?session_id={sid}")

                    resp = client.get(ready["url"])
                    self.assertEqual(resp.status_code, 200)
                    self.assertIn(resp.headers["content-type"], ("video/mp4", "video/webm"))
                    self.assertEqual(resp.headers.get("cache-control"), "private, no-store")
                    self.assertGreater(len(resp.content), 0)

                    missing = client.get("/api/comparison/video?session_id=wrong-id")
                    self.assertEqual(missing.status_code, 404)
            finally:
                release_export.set()


if __name__ == "__main__":
    unittest.main()
