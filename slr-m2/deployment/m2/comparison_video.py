"""Lightweight background video export for /video-comparison playback."""
from __future__ import annotations

import math
import os
from pathlib import Path
import shutil
import subprocess
import threading

import cv2
import numpy as np


MAX_COMPARISON_VIDEO_BYTES = 64 * 1024 * 1024
_DEFAULT_WINDOWS_FFMPEG = Path(r"C:\ffmpeg\bin\ffmpeg.exe")


def _find_ffmpeg() -> str | None:
    configured = os.environ.get("PBL6_FFMPEG_BIN")
    if configured:
        return configured if Path(configured).is_file() else None
    found = shutil.which("ffmpeg")
    if found:
        return found
    if os.name == "nt" and _DEFAULT_WINDOWS_FFMPEG.is_file():
        return str(_DEFAULT_WINDOWS_FFMPEG)
    return None


def public_comparison_video(info: dict | None) -> dict | None:
    """Strip internal filesystem paths before exposing comparison video state over HTTP."""
    if info is None:
        return None
    return {key: value for key, value in info.items() if key != "path"}


class ComparisonVideoRecorder:
    """Retain JPEG-compressed frames under a RAM cap and export CFR video in the background."""

    def __init__(
        self,
        output_dir: Path,
        session_id: str,
        fps: float = 25.0,
        *,
        max_bytes: int = MAX_COMPARISON_VIDEO_BYTES,
        jpeg_quality: int = 70,
    ) -> None:
        self._output_dir = Path(output_dir)
        self._session_id = session_id
        self._fps = float(fps)
        self._max_bytes = int(max_bytes)
        self._jpeg_quality = int(jpeg_quality)
        self._frames: list[tuple[float, bytes]] = []
        self._total_bytes = 0
        self._last_ts = -1.0
        self._closed = False
        self._error: str | None = None
        self._lock = threading.Lock()

    def offer(self, timestamp: float, frame: np.ndarray) -> None:
        with self._lock:
            if self._closed or self._error is not None:
                return
            if not math.isfinite(timestamp) or timestamp < 0:
                return
            if timestamp <= self._last_ts:
                return
        ok, encoded = cv2.imencode(".jpg", frame, [int(cv2.IMWRITE_JPEG_QUALITY), self._jpeg_quality])
        if not ok:
            return
        payload = encoded.tobytes()
        with self._lock:
            if self._closed or self._error is not None or timestamp <= self._last_ts:
                return
            if self._total_bytes + len(payload) > self._max_bytes:
                self._error = "Comparison video RAM limit exceeded."
                return
            self._frames.append((float(timestamp), payload))
            self._total_bytes += len(payload)
            self._last_ts = float(timestamp)

    def fail(self, reason: str) -> None:
        with self._lock:
            if self._error is None:
                self._error = reason

    def close(self) -> None:
        with self._lock:
            self._closed = True

    def finish(self) -> dict:
        with self._lock:
            self._closed = True
            frames = self._frames
            self._frames = []
            self._total_bytes = 0
            error = self._error
        if error is not None:
            return {"session_id": self._session_id, "status": "error", "error": error}
        if not frames:
            return {"session_id": self._session_id, "status": "error", "error": "No camera frames were captured."}

        try:
            self._output_dir.mkdir(parents=True, exist_ok=True)
            final_path, media_type, written, duration = self._encode_cfr(frames)
            self._prune_old(final_path)
        except Exception as exc:
            return {"session_id": self._session_id, "status": "error", "error": str(exc)}
        finally:
            frames.clear()

        return {
            "session_id": self._session_id,
            "status": "ready",
            "path": str(final_path),
            "media_type": media_type,
            "duration": round(duration, 3),
            "frames": written,
            "url": f"/api/comparison/video?session_id={self._session_id}",
        }

    def _encode_cfr(self, frames: list[tuple[float, bytes]]) -> tuple[Path, str, int, float]:
        ts = np.array([item[0] for item in frames], dtype=np.float64)
        last_ts = float(ts[-1])
        first_frame = cv2.imdecode(np.frombuffer(frames[0][1], dtype=np.uint8), cv2.IMREAD_COLOR)
        if first_frame is None:
            raise ValueError("Cannot decode first captured frame.")
        height, width = first_frame.shape[:2]

        # Sample onto a uniform CFR grid so video playback time matches M1 segment timestamps.
        count = max(1, int(math.floor(last_ts * self._fps + 1e-8)) + 1)
        ticks = np.arange(count, dtype=np.float64) / self._fps
        if len(ts) == 1:
            indices = np.zeros(count, dtype=np.int64)
        else:
            midpoints = (ts[:-1] + ts[1:]) / 2.0
            indices = np.searchsorted(midpoints, ticks, side="left")

        ffmpeg_bin = _find_ffmpeg()
        if ffmpeg_bin is not None:
            staging_mp4 = self._output_dir / f".{self._session_id}.partial.mp4"
            final_mp4 = self._output_dir / f"{self._session_id}.mp4"
            try:
                written = self._write_ffmpeg_mp4(ffmpeg_bin, staging_mp4, frames, indices, first_frame, width, height)
                if staging_mp4.is_file() and staging_mp4.stat().st_size > 0 and written > 0:
                    staging_mp4.replace(final_mp4)
                    return final_mp4, "video/mp4", written, max(last_ts, written / self._fps)
            except Exception:
                staging_mp4.unlink(missing_ok=True)
            else:
                staging_mp4.unlink(missing_ok=True)

        staging_webm = self._output_dir / f".{self._session_id}.partial.webm"
        final_webm = self._output_dir / f"{self._session_id}.webm"
        try:
            written = self._write_opencv_webm(staging_webm, frames, indices, first_frame, width, height)
            if not staging_webm.is_file() or staging_webm.stat().st_size == 0 or written == 0:
                raise ValueError("Comparison WebM export produced an empty file.")
            staging_webm.replace(final_webm)
            return final_webm, "video/webm", written, max(last_ts, written / self._fps)
        except Exception:
            staging_webm.unlink(missing_ok=True)
            raise

    def _iter_cfr_frames(
        self,
        frames: list[tuple[float, bytes]],
        indices: np.ndarray,
        first_frame: np.ndarray,
        width: int,
        height: int,
    ):
        cached_idx = 0
        cached_bgr = first_frame
        for raw_idx in indices:
            idx = int(raw_idx)
            if idx != cached_idx:
                decoded = cv2.imdecode(np.frombuffer(frames[idx][1], dtype=np.uint8), cv2.IMREAD_COLOR)
                if decoded is not None:
                    if decoded.shape[1] != width or decoded.shape[0] != height:
                        decoded = cv2.resize(decoded, (width, height))
                    cached_bgr = decoded
                    cached_idx = idx
            yield cached_bgr

    def _write_ffmpeg_mp4(
        self,
        ffmpeg_bin: str,
        staging: Path,
        frames: list[tuple[float, bytes]],
        indices: np.ndarray,
        first_frame: np.ndarray,
        width: int,
        height: int,
    ) -> int:
        cmd = [
            ffmpeg_bin,
            "-y",
            "-loglevel",
            "error",
            "-f",
            "rawvideo",
            "-pix_fmt",
            "bgr24",
            "-s",
            f"{width}x{height}",
            "-r",
            f"{self._fps}",
            "-i",
            "pipe:0",
            "-an",
            "-vf",
            "pad=ceil(iw/2)*2:ceil(ih/2)*2",
            "-c:v",
            "libx264",
            "-preset",
            "ultrafast",
            "-crf",
            "28",
            "-pix_fmt",
            "yuv420p",
            "-g",
            "25",
            "-movflags",
            "+faststart",
            str(staging),
        ]
        proc = subprocess.Popen(cmd, stdin=subprocess.PIPE, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)
        written = 0
        broken = False
        try:
            assert proc.stdin is not None
            for bgr in self._iter_cfr_frames(frames, indices, first_frame, width, height):
                try:
                    proc.stdin.write(np.ascontiguousarray(bgr).tobytes())
                    written += 1
                except BrokenPipeError:
                    broken = True
                    break
        finally:
            if proc.stdin is not None:
                try:
                    proc.stdin.close()
                except OSError:
                    pass
        stderr = proc.stderr.read().decode("utf-8", errors="replace").strip() if proc.stderr is not None else ""
        if proc.stderr is not None:
            proc.stderr.close()
        returncode = proc.wait(timeout=120)
        if broken or returncode != 0:
            raise RuntimeError(stderr or f"ffmpeg exited with status {returncode}")
        return written

    def _write_opencv_webm(
        self,
        staging: Path,
        frames: list[tuple[float, bytes]],
        indices: np.ndarray,
        first_frame: np.ndarray,
        width: int,
        height: int,
    ) -> int:
        writer = cv2.VideoWriter(str(staging), cv2.VideoWriter_fourcc(*"VP80"), self._fps, (width, height))
        if not writer.isOpened():
            raise ValueError("Cannot open VP8 WebM fallback writer.")
        written = 0
        try:
            for bgr in self._iter_cfr_frames(frames, indices, first_frame, width, height):
                writer.write(bgr)
                written += 1
        finally:
            writer.release()
        return written

    def _prune_old(self, keep: Path) -> None:
        for entry in self._output_dir.iterdir():
            if entry == keep or not entry.is_file():
                continue
            if entry.suffix.lower() in (".mp4", ".webm") and not entry.name.startswith("."):
                try:
                    entry.unlink(missing_ok=True)
                except OSError:
                    pass
