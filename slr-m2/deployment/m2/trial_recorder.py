"""Lossless Lite recording, independent of the recognition frame buffer."""

from __future__ import annotations

import hashlib
import json
import threading
from collections import deque
from pathlib import Path

import cv2
import numpy as np


MAX_TRIAL_FRAME_BYTES = 2 * 1024**3


class TrialRecorder:
    """Retain camera frames during capture and export only after recognition drains."""

    def __init__(self, path: Path, fps: float, *, max_bytes: int = MAX_TRIAL_FRAME_BYTES) -> None:
        self._path = path
        self._staging = path.with_name(f".{path.stem}.partial{path.suffix}")
        self._fps = fps
        self._frames: deque[tuple[float, np.ndarray]] = deque()
        self._frame_bytes = 0
        self._max_bytes = max_bytes
        self._closed = False
        self._lock = threading.Lock()
        self._error: str | None = None
        self._written = 0

    def offer(self, timestamp: float, frame: np.ndarray) -> None:
        with self._lock:
            if self._closed or self._error is not None:
                return
            if self._frame_bytes + frame.nbytes > self._max_bytes:
                self._error = "Trial recording RAM limit exceeded. The recording is incomplete."
                return
            # The live camera supplies a fresh frame and its other consumers only read it.
            self._frames.append((timestamp, frame))
            self._frame_bytes += frame.nbytes

    def fail(self, reason: str) -> None:
        with self._lock:
            if self._error is None:
                self._error = reason

    def close(self) -> None:
        with self._lock:
            self._closed = True

    def finish(self, timeout: float = 300.0) -> dict:
        with self._lock:
            self._closed = True
            frames, self._frames = self._frames, deque()
            self._frame_bytes = 0
            if self._error is not None:
                return {"error": self._error}
            if not frames:
                return {"error": "No camera frames were captured."}
        worker = threading.Thread(target=self._run, args=(frames,), name="m2-trial-recorder", daemon=True)
        worker.start()
        worker.join(timeout=timeout)
        with self._lock:
            if self._written == 0 and self._error is None:
                self._error = "Trial recording did not finish in time."
            error = self._error
            written = self._written
        if error is not None:
            if written:
                self._discard(self._staging)
            return {"error": error}

        try:
            self._staging.replace(self._path)
            self._timestamps(self._staging).replace(self._timestamps(self._path))
        except OSError as error:
            self._discard(self._staging)
            self._discard(self._path)
            return {"error": f"Cannot publish trial recording: {error}"}
        return {"video": str(self._path), "frames": written}

    @staticmethod
    def _timestamps(video: Path) -> Path:
        return video.with_suffix(".timestamps.json")

    @staticmethod
    def _digest(frame: np.ndarray) -> bytes:
        return hashlib.blake2s(np.ascontiguousarray(frame), digest_size=16).digest()

    def _discard(self, video: Path) -> None:
        for path in (video, self._timestamps(video)):
            try:
                path.unlink(missing_ok=True)
            except OSError:
                pass

    def _run(self, frames: deque[tuple[float, np.ndarray]]) -> None:
        try:
            timestamps, digests = self._write(frames)
            if self._error is not None:
                return
            self._verify(digests)
            self._timestamps(self._staging).write_text(json.dumps(timestamps), encoding="utf-8")
            with self._lock:
                if self._error is None:
                    self._written = len(timestamps)
        except (OSError, ValueError, cv2.error) as error:
            self.fail(f"Cannot save trial recording: {error}")
        finally:
            frames.clear()
            if not self._written:
                self._discard(self._staging)

    def _write(self, frames: deque[tuple[float, np.ndarray]]) -> tuple[list[float], list[bytes]]:
        writer = None
        timestamps: list[float] = []
        digests: list[bytes] = []
        try:
            while frames and self._error is None:
                timestamp, frame = frames.popleft()
                if writer is None:
                    height, width = frame.shape[:2]
                    self._staging.parent.mkdir(parents=True, exist_ok=True)
                    writer = cv2.VideoWriter(
                        str(self._staging), cv2.VideoWriter_fourcc(*"FFV1"), self._fps, (width, height)
                    )
                    if not writer.isOpened():
                        raise ValueError("Cannot open lossless FFV1 writer.")
                if frame.shape != (height, width, 3) or frame.dtype != np.uint8:
                    raise ValueError("Camera frame format changed during recording.")
                if not np.isfinite(timestamp) or timestamp < 0 or (timestamps and timestamp <= timestamps[-1]):
                    raise ValueError("Camera timestamps must be finite and strictly increasing.")
                writer.write(frame)
                timestamps.append(timestamp)
                digests.append(self._digest(frame))
        finally:
            if writer is not None:
                writer.release()
        if not timestamps and self._error is None:
            raise ValueError("No camera frames were captured.")
        return timestamps, digests

    def _verify(self, digests: list[bytes]) -> None:
        reader = cv2.VideoCapture(str(self._staging))
        try:
            for expected in digests:
                if self._error is not None:
                    return
                ok, frame = reader.read()
                if not ok or self._digest(frame) != expected:
                    raise ValueError("Saved video does not match the original camera frames.")
            if reader.read()[0]:
                raise ValueError("Saved video contains extra frames.")
        finally:
            reader.release()
