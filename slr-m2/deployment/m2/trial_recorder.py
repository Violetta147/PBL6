"""Lossless Lite recording, independent of the recognition frame buffer."""

from __future__ import annotations

import hashlib
import json
import queue
import threading
from pathlib import Path

import cv2
import numpy as np


class TrialRecorder:
    """One producer, one writer, and one close/finish owner per camera session."""

    def __init__(self, path: Path, fps: float) -> None:
        self._path = path
        self._staging = path.with_name(f".{path.stem}.partial{path.suffix}")
        self._fps = fps
        self._frames: queue.Queue[tuple[float, np.ndarray]] = queue.Queue(maxsize=13)
        self._closed = threading.Event()
        self._lock = threading.Lock()
        self._error: str | None = None
        self._written = 0
        self._worker = threading.Thread(target=self._run, name="m2-trial-recorder", daemon=True)
        self._worker.start()

    def offer(self, timestamp: float, frame: np.ndarray) -> None:
        if self._closed.is_set() or self._error is not None:
            return
        try:
            self._frames.put_nowait((timestamp, frame))
        except queue.Full:
            self.fail("Trial recording queue is full. The recording is incomplete.")

    def fail(self, reason: str) -> None:
        with self._lock:
            if self._error is None:
                self._error = reason

    def close(self) -> None:
        self._closed.set()

    def finish(self, timeout: float) -> dict:
        self._worker.join(timeout=timeout)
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

    def _run(self) -> None:
        try:
            timestamps, digests = self._write()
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
            if not self._written:
                self._discard(self._staging)

    def _write(self) -> tuple[list[float], list[bytes]]:
        writer = None
        timestamps: list[float] = []
        digests: list[bytes] = []
        try:
            while self._error is None:
                try:
                    timestamp, frame = self._frames.get(timeout=0.05)
                except queue.Empty:
                    if self._closed.is_set() and self._frames.empty():
                        break
                    continue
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
