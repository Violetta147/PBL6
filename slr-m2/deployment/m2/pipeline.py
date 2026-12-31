"""Non-blocking M2.1 live SLR session pipeline built directly on frozen M1 Segmenter."""
from __future__ import annotations

from collections import deque
from contextlib import contextmanager
from dataclasses import asdict, dataclass, replace
import ctypes
import inspect
import json
import math
import os
import platform
import queue
import random
import tempfile
import threading
import time
from pathlib import Path
from typing import Any, Callable, TYPE_CHECKING
import uuid

import cv2
import numpy as np

from deployment.m1.common import ROOT
from deployment.m1.segmenter import Config, Segmenter, TrackingSegmenter, arm_states
from deployment.m1.phase_segmenter import PhaseArms, PhaseSegmenter
from deployment.m2.classifier import POSE_SLOTS, extract_pose_8
from deployment.m2.comparison_video import ComparisonVideoRecorder, public_comparison_video
from deployment.m2.pose_metrics import PoseMetrics
from deployment.m2.remote_clients import ExtractionUnavailable
from deployment.m2.trial_recorder import TrialRecorder
from deployment.m2.trial_log import save_trial

if TYPE_CHECKING:
    from deployment.m2.remote_clients import RemotePoseClient

SCHEMA_VERSION = "m2.v1"
FROZEN_CONFIG_PATH = ROOT / "deployment/m1/frozen-config.json"
DEFAULT_UTTERANCE_REST_SECONDS = 4.0
UTTERANCE_TRACKING_GRACE_SECONDS = 0.5
TIMESTAMP_TOLERANCE = 1e-9
LIVE_CAPTURE_FPS = 25
MAX_PENDING_POSE_FRAMES = 1
_extract_pose_8 = extract_pose_8


def _log_memory(session_id, phase, **extra):
    """Keep diagnostics independent of video export, including failed trials."""
    if platform.system() != "Linux":
        return
    try:
        fields = {}
        for path, keys in (("/proc/self/status", ("VmRSS", "VmSwap")),
                           ("/proc/meminfo", ("MemAvailable", "SwapTotal", "SwapFree"))):
            for line in Path(path).read_text().splitlines():
                name, _, value = line.partition(":")
                if name in keys:
                    fields[name] = int(value.split()[0])
        print("SLR_MEMORY", json.dumps(dict(
            session_id=session_id, phase=phase, timestamp=time.time(),
            rss_kib=fields["VmRSS"], process_swap_kib=fields["VmSwap"],
            available_kib=fields["MemAvailable"],
            system_swap_kib=fields["SwapTotal"] - fields["SwapFree"], **extra)), flush=True)
    except (OSError, KeyError, IndexError, ValueError):
        # Missing procfs or a closed output stream must not block session teardown.
        return


def _release_memory(session_id):
    _log_memory(session_id, "before_trim")
    trimmed = None
    if platform.system() == "Linux":
        try:
            trim = ctypes.CDLL(None).malloc_trim
            trim.argtypes = [ctypes.c_size_t]
            trim.restype = ctypes.c_int
            trimmed = bool(trim(0))
        except (AttributeError, OSError):
            pass  # Non-glibc systems may not provide malloc_trim.
    _log_memory(session_id, "cleanup", trimmed=trimmed)


class PoseBacklog:
    """Ordered real frames. Caller holds _pose_cond. Never fabricate timestamps."""

    MAX_AGE = 1.6  # leave room for Vision, segment closure and classification
    BURST = 0.35

    def __init__(self, enabled):
        self.enabled = enabled
        self.capacity = int(self.MAX_AGE * LIVE_CAPTURE_FPS) + 1 if enabled else MAX_PENDING_POSE_FRAMES
        self.sent = deque(maxlen=12)
        self.last_ts = None
        self.residual = 0.
        self.drops = self.long_gaps = 0
        self.max_gap = self.wait = 0.

    def _drop(self, frames, metrics):
        seq, _, _ = frames.popleft()
        self.drops += 1
        if metrics is not None:
            metrics.drop(seq)

    def append(self, frames, frame, metrics=None):
        while frames and (len(frames) >= self.capacity or
                          frame[1] - frames[0][1] > self.MAX_AGE):
            self._drop(frames, metrics)
        frames.append(frame)

    def take(self, frames, now, metrics=None):
        # now uses the camera clock. Expire even if capture stopped during a stall.
        while self.enabled and frames and now - frames[0][1] > self.MAX_AGE:
            self._drop(frames, metrics)
        if not frames:
            return None
        self.sent.append(now)
        lag = now - frames[0][1]
        if self.enabled and lag > self.BURST and self.last_ts is not None:
            # Match sustainable throughput. Correct backlog gradually, not by
            # jumping straight to the newest pose after a slow response.
            period = (now - self.sent[0]) / (len(self.sent) - 1)
            step = min(.24, period * (1 + .35 * (lag - self.BURST)))
            target = self.last_ts + step + self.residual
            while len(frames) > 1 and (frames[0][1] + frames[1][1]) / 2 < target:
                self._drop(frames, metrics)
            self.residual = max(-.02, min(.02, target - frames[0][1]))
        else:
            self.residual = 0.
        frame = frames.popleft()
        self.wait = max(0., now - frame[1])
        if self.last_ts is not None:
            gap = frame[1] - self.last_ts
            self.max_gap = max(self.max_gap, gap)
            self.long_gaps += int(gap > .15 + TIMESTAMP_TOLERANCE)
        self.last_ts = frame[1]
        return frame

    def status(self, frames):
        return dict(pose_queue_policy="bounded" if self.enabled else "latest",
                    pose_queue_depth=len(frames), pose_dropped=self.drops,
                    pose_wait_ms=round(1000*self.wait), pose_max_gap_ms=round(1000*self.max_gap),
                    pose_gaps_over_150ms=self.long_gaps)


class PoseRateLimit:
    """Keep the first real frame per time slot without slowing camera capture."""

    def __init__(self, fps=None, jitter_ms=0, loss_ms=0):
        if fps not in (None, 10, 15, 20):
            raise ValueError("Pose FPS must be 10, 15, 20 or unlimited")
        self.fps = fps
        self.jitter_ms = jitter_ms
        self.loss_ms = loss_ms
        self.random = random.Random(42)
        self.loss_frames = 0
        self.origin = None
        self.last_slot = -1

    def accept(self, timestamp):
        if self.fps is None:
            return True
        if self.origin is None:
            self.origin = timestamp
        slot = math.floor((timestamp - self.origin) * self.fps + TIMESTAMP_TOLERANCE)
        if slot <= self.last_slot:
            return False
        self.last_slot = slot
        return True

    def simulate(self, timestamp):
        delay = self.random.uniform(0, self.jitter_ms / 1000) if self.jitter_ms else 0.
        # Start one second into each three-second interval. Use capture time,
        # so changing camera rate does not change the duration of the outage.
        lost = bool(self.loss_ms and 1 <= timestamp % 3 < 1 + self.loss_ms / 1000)
        self.loss_frames += int(lost)
        return delay, lost

    def settings(self):
        return dict(pose_fps_limit=self.fps, jitter_ms=self.jitter_ms,
                    loss_ms=self.loss_ms, simulated_loss_frames=self.loss_frames)


def load_frozen_config(path: Path = FROZEN_CONFIG_PATH) -> Config:
    data = json.loads(Path(path).read_text(encoding="utf-8"))
    return Config(**data)


class FrameRingBuffer:
    """Bounded timestamp-indexed ring buffer keeping pre-onset & active frames in RAM."""

    def __init__(self, max_seconds: float = 20.0) -> None:
        self.max_seconds = float(max_seconds)
        self._items: deque[tuple[float, np.ndarray]] = deque()
        self._lock = threading.Lock()

    def append(self, timestamp: float, frame: np.ndarray) -> None:
        with self._lock:
            self._items.append((timestamp, frame))
            cutoff = timestamp - self.max_seconds
            while len(self._items) > 1 and self._items[0][0] < cutoff:
                self._items.popleft()

    def slice(self, start: float, end: float) -> tuple[list[np.ndarray], list[float]]:
        with self._lock:
            frames: list[np.ndarray] = []
            timestamps: list[float] = []
            for ts, frame in self._items:
                if start <= ts <= end:
                    frames.append(frame.copy())
                    timestamps.append(ts)
            return frames, timestamps

    def clear(self) -> None:
        with self._lock:
            self._items.clear()


def _accepts_kwargs(fn: Any, required_names: tuple[str, ...]) -> bool:
    try:
        sig = inspect.signature(fn)
    except (TypeError, ValueError):
        return False
    params = sig.parameters.values()
    if any(p.kind == inspect.Parameter.VAR_KEYWORD for p in params):
        return True
    param_names = set(sig.parameters.keys())
    return all(name in param_names for name in required_names)


class _UtteranceRestTimer:
    """Count observed rest time, pausing across brief tracking losses."""

    def __init__(self, config: Config) -> None:
        self._config = config
        self._last_timestamp: float | None = None
        self._last_rest: float | None = None
        self._rest_seconds = 0.0

    def observe(self, timestamp: float, arms: list[str | None]) -> bool:
        previous_timestamp = self._last_timestamp
        self._last_timestamp = timestamp
        timestamp_gap = (
            previous_timestamp is not None
            and timestamp - previous_timestamp > self._config.gap + TIMESTAMP_TOLERANCE
        )
        if timestamp_gap or "active" in arms:
            self._last_rest = None
            self._rest_seconds = 0.0

        if not all(arm == "rest" for arm in arms):
            return False

        if self._last_rest is not None:
            elapsed = timestamp - self._last_rest
            if self._last_rest == previous_timestamp:
                self._rest_seconds += elapsed
            elif elapsed > UTTERANCE_TRACKING_GRACE_SECONDS + TIMESTAMP_TOLERANCE:
                self._rest_seconds = 0.0

        self._last_rest = timestamp
        return self._rest_seconds + TIMESTAMP_TOLERANCE >= self._config.utterance_rest


@dataclass
class _PendingPose:
    seq: int
    timestamp: float
    run_hands: bool
    timing: dict[str, Any] | None
    deadline: float = 0.0


class LiveSessionManager:
    """Coordinates live capture, M1 arms-down segmentation, FIFO 07b worker, and event broadcasts."""

    def __init__(
        self,
        classifier_fn: Callable[[list[np.ndarray], list[float]], dict[str, Any]],
        config: Config | None = None,
        on_event: Callable[[dict[str, Any]], None] | None = None,
        max_queue_size: int = 16,
        ring_seconds: float = 20.0,
        pose_provider: Callable[[np.ndarray, str], tuple[list[list[float]], list[float]]] | None = None,
        on_capture_start: Callable[[str], None] | None = None,
        measure_pose: bool = False,
        pipelined_pose_client: RemotePoseClient | None = None,
        recover_tracking: bool = False,
        learned_segmentation: bool = False,
    ) -> None:
        self._classifier_fn = classifier_fn
        self._classifier_accepts_stream = _accepts_kwargs(
            classifier_fn, ("session_id", "start", "end", "target_seq")
        )
        self.config = config or replace(load_frozen_config(), utterance_rest=DEFAULT_UTTERANCE_REST_SECONDS)
        self._on_event = on_event
        self._max_queue_size = max_queue_size
        self._ring_seconds = ring_seconds
        self._pose_provider = pose_provider
        self._on_capture_start = on_capture_start
        self._measure_pose = measure_pose
        self._pipelined_pose_client = pipelined_pose_client
        self.pose_metrics: PoseMetrics | None = None

        self._state_lock = threading.RLock()
        self._frame_lock = threading.RLock()
        self._latest_frame: np.ndarray | None = None

        self._epoch = 0
        self._event_seq = 0
        self._session_id: str | None = None
        self._comparison = False
        self.lite_sentence_bank = None
        self._lite_match = None
        self.default_pose_fps_limit = None
        self._recording_pending = False
        self._comparison_video_dir = Path(
            os.environ.get("PBL6_COMPARISON_VIDEO_DIR") or (Path(tempfile.gettempdir()) / "pbl6-comparison-videos")
        )
        self._comparison_recorder: ComparisonVideoRecorder | None = None
        self._comparison_video: dict[str, Any] | None = None
        self._running = False
        self._draining = False
        self._stop_event = threading.Event()

        self._segmenter_type = (PhaseSegmenter if learned_segmentation else
                                TrackingSegmenter if recover_tracking else Segmenter)
        self._segmenter = self._segmenter_type(self.config)
        self._utterance_rest = _UtteranceRestTimer(self.config)
        self._utterance_id = 0
        self._last_manual_utterance_end = -1.0
        self._utterance_segment_count = 0
        self._ring = FrameRingBuffer(max_seconds=ring_seconds)
        # Unbounded queue for tiny control events; heavy segment jobs are capped by _pending_segments.
        self._work_queue: queue.Queue[dict[str, Any]] = queue.Queue()
        self._pending_segments = 0

        self._capture_thread: threading.Thread | None = None
        self._pose_thread: threading.Thread | None = None
        self._worker_thread: threading.Thread | None = None

        # Session history retained on screen after stop_session().
        self._arms: list[str | None] = [None, None]
        self._glosses: list[dict[str, Any]] = []
        self._utterances: list[dict[str, Any]] = []
        self._pending_utterance_items: dict[str, list[dict[str, Any]]] = {}
        self._closed_utterances: set[str] = set()
        self._incomplete_events: list[dict[str, Any]] = []
        self._last_error: str | None = None
        self._consecutive_pose_errors = 0
        self._capture_open_event = threading.Event()
        self._capture_open_error: Exception | None = None
        self._last_status_emit = 0.0
        self._capture_fps = 0.0
        self._pose_fps = 0.0
        self._pose_limit = PoseRateLimit()
        self._pose_frames: deque[tuple[int, float, np.ndarray]] = deque()
        self._last_streamed_seq = 0
        self._pose_cond = threading.Condition()
        self._backlog = PoseBacklog(learned_segmentation)
        self._camera_origin = None

    def _emit(self, event_type: str, payload: dict[str, Any]) -> dict[str, Any]:
        with self._state_lock:
            self._event_seq += 1
            event = {
                "schema_version": SCHEMA_VERSION,
                "event_id": f"{self._session_id or 'idle'}:{self._epoch}:{self._event_seq}",
                "session_id": self._session_id,
                "epoch": self._epoch,
                "type": event_type,
                "wall_time": time.time(),
                **payload,
            }
            # Comparison trials must never enqueue messages on connected conversation clients.
            if self._comparison:
                return event
        if self._on_event is not None:
            try:
                self._on_event(event)
            except Exception:
                pass
        return event

    def get_latest_frame(self) -> np.ndarray | None:
        with self._frame_lock:
            return None if self._latest_frame is None else self._latest_frame.copy()

    def pick_gloss_candidate(
        self, session_id: str, segment_id: str, label_id: int, *, allow_closed: bool = False
    ) -> dict[str, Any]:
        with self._state_lock:
            if self._comparison:
                raise ValueError("Không sửa kết quả so sánh.")
            if session_id != self._session_id:
                raise ValueError("Phiên ký đã thay đổi.")
            for index, record in enumerate(self._glosses):
                if record["segment_id"] == segment_id:
                    break
            else:
                raise ValueError("Không tìm thấy ký hiệu trong phiên này.")

            selected = record.get("selected_candidate")
            if selected is not None:
                if selected["label_id"] == label_id:
                    return record
                raise ValueError("Ký hiệu này đã được xác nhận.")
            if record["utterance_id"] in self._closed_utterances and not allow_closed:
                raise ValueError("Lượt ký đã chốt.")
            if not record["raw"]["low_confidence"]:
                raise ValueError("Ký hiệu này đã rõ.")
            candidate = next(
                (item for item in record["raw"]["top5"][:3] if item["label_id"] == label_id),
                None,
            )
            if candidate is None:
                raise ValueError("Ứng viên nằm ngoài ba gợi ý của ký hiệu.")

            updated = {**record, "selected_candidate": candidate}
            self._glosses[index] = updated
            pending = self._pending_utterance_items.get(record["utterance_id"])
            if pending is not None:
                pending[pending.index(record)] = updated
            self._emit("gloss_corrected", {"gloss": updated})
            return updated

    def _rest_remaining(self) -> float | None:
        if not self._utterance_segment_count or not all(arm == "rest" for arm in self._arms):
            return None
        return round(max(0.0, self.config.utterance_rest - self._utterance_rest._rest_seconds), 3)

    def run_if_idle(self, action: Callable[[], None]) -> bool:
        """Exclude new session starts during a short, prevalidated model swap."""
        with self._state_lock:
            if self._running or self._draining or self._pending_segments:
                return False
            action()
            return True

    def get_comparison_video(self, session_id: str) -> tuple[Path, str] | None:
        with self._state_lock:
            info = self._comparison_video
            if (
                info is None
                or info.get("status") != "ready"
                or info.get("session_id") != session_id
                or not info.get("path")
            ):
                return None
            path = Path(info["path"])
            media_type = str(info.get("media_type", "video/mp4"))
        return (path, media_type) if path.is_file() else None

    def snapshot(self) -> dict[str, Any]:
        with self._state_lock:
            return {
                "schema_version": SCHEMA_VERSION,
                "session_id": self._session_id,
                "epoch": self._epoch,
                "running": self._running,
                "draining": self._draining,
                "segmenter_state": self._segmenter.state,
                "rest_remaining_seconds": self._rest_remaining(),
                "arms": list(self._arms),
                "queue_depth": self._pending_segments,
                "capture_fps": round(self._capture_fps, 1),
                "pose_fps": round(self._pose_fps, 1),
                "simulation_available": self._segmenter_type is PhaseSegmenter,
                **self._pose_limit.settings(),
                **self._backlog.status(self._pose_frames),
                "config": asdict(self.config),
                "glosses": list(self._glosses),
                "comparison": self._comparison,
                "comparison_video": public_comparison_video(self._comparison_video),
                "lite_match": self._lite_match,
                "utterances": list(self._utterances),
                "incomplete_events": [{"crop_rescue": None, **event} for event in self._incomplete_events],
                "last_error": self._last_error,
                "trial_recording": getattr(self, "_trial_recording", None),
            }

    def _new_pose_limit(self, fps, jitter_ms, loss_ms):
        if (jitter_ms or loss_ms) and self._segmenter_type is not PhaseSegmenter:
            raise ValueError("Mô phỏng cần front_dtw_v1.")
        return PoseRateLimit(fps, jitter_ms, loss_ms)

    def set_pose_limit(self, session_id, fps, jitter_ms=0, loss_ms=0):
        with self._state_lock:
            if not self._running or self._draining or session_id != self._session_id:
                raise ValueError("Phiên camera đã thay đổi.")
            if self._pose_thread is None:
                raise ValueError("Giới hạn FPS chỉ áp dụng cho camera trực tiếp.")
            self._pose_limit = self._new_pose_limit(fps, jitter_ms, loss_ms)

    def _reset_session_state(self, pose_fps_limit=None, jitter_ms=0, loss_ms=0, *, comparison=False,
                             record_trial=False) -> str:
        limit = self._new_pose_limit(pose_fps_limit, jitter_ms, loss_ms)
        with self._state_lock:
            if self._running or self._draining:
                raise RuntimeError("A session is already active or draining")
            if record_trial and self._recording_pending:
                raise RuntimeError("Đang lưu video lượt trước.")
            self._comparison = comparison
            self._lite_match = None
            self._pose_limit = limit
            self._epoch += 1
            self._event_seq = 0
            self._session_id = f"live-{uuid.uuid4().hex[:10]}"
            self._running = True
            self.pose_metrics = None
            self._draining = False
            self._stop_event.clear()
            self._segmenter = self._segmenter_type(self.config)
            self._utterance_rest = _UtteranceRestTimer(self.config)
            self._utterance_id = 0
            self._last_manual_utterance_end = -1.0
            self._utterance_segment_count = 0
            self._ring = FrameRingBuffer(max_seconds=self._ring_seconds)
            self._work_queue = queue.Queue()
            self._pending_segments = 0
            self._arms = [None, None]
            self._glosses = []
            self._utterances = []
            self._pending_utterance_items = {}
            self._closed_utterances = set()
            self._incomplete_events = []
            self._last_error = None
            self._trial_recording = None
            self._recorder: TrialRecorder | None = None
            self._comparison_recorder = None
            self._comparison_video = None
            self._consecutive_pose_errors = 0
            self._capture_open_event = threading.Event()
            self._capture_open_error = None
            self._capture_fps = 0.0
            self._pose_fps = 0.0
            with self._pose_cond:
                self._pose_frames.clear()
                self._backlog = PoseBacklog(self._segmenter_type is PhaseSegmenter)
                self._camera_origin = None
            self._last_streamed_seq = 0
            _log_memory(self._session_id, "start", recording=record_trial)
            return self._session_id

    def start_manual_session(self) -> str:
        """Start a session driven via feed_step() (used in unit tests & external frame feeders)."""
        if self._running or self._draining:
            raise RuntimeError("A session is already active or draining")
        session_id = self._reset_session_state()
        self._worker_thread = threading.Thread(
            target=self._worker_loop,
            args=(session_id, self._epoch),
            daemon=True,
            name="m2-classifier-worker",
        )
        self._worker_thread.start()
        self._emit("session_started", {"source": "manual", "config": asdict(self.config)})
        return session_id

    def start_camera_session(
        self,
        camera_index: int = 0,
        video_path: str | None = None,
        realtime_video: bool = True,
        pose_fps_limit: int | None = None,
        jitter_ms: int = 0,
        loss_ms: int = 0,
        *, comparison: bool = False,
    ) -> str:
        """Start a live webcam or video-file session with non-blocking worker."""
        if self._running or self._draining:
            raise RuntimeError("A session is already active or draining")
        if video_path and (pose_fps_limit is not None or jitter_ms or loss_ms):
            raise ValueError("Pose FPS limits require a live camera")
        if not video_path and pose_fps_limit is None:
            pose_fps_limit = self.default_pose_fps_limit
        recording_dir = os.environ.get("PBL6_TRIAL_RECORDING_DIR")
        record_trial = bool(recording_dir and not video_path and
                            (not comparison or os.environ.get("PBL6_RECORD_COMPARISON") == "1"))
        session_id = self._reset_session_state(
            pose_fps_limit, jitter_ms, loss_ms, comparison=comparison, record_trial=record_trial)
        epoch = self._epoch

        self._worker_thread = threading.Thread(
            target=self._worker_loop,
            args=(session_id, epoch),
            daemon=True,
            name="m2-classifier-worker",
        )
        self._worker_thread.start()

        if video_path:
            with self._state_lock:
                if not self._running or self._epoch != epoch:
                    raise RuntimeError("Camera session stopped during startup.")
                if comparison:
                    self._comparison_recorder = ComparisonVideoRecorder(
                        self._comparison_video_dir, session_id, LIVE_CAPTURE_FPS
                    )
                self._capture_thread = threading.Thread(
                    target=self._capture_loop,
                    args=(session_id, epoch, camera_index, video_path, realtime_video, self._comparison_recorder),
                    daemon=True,
                    name="m2-capture-pose",
                )
                self._capture_thread.start()
            self._capture_open_event.wait(timeout=3.0)
            if self._capture_open_error is not None:
                err = self._capture_open_error
                self.stop_session(wait_timeout=1.0)
                with self._state_lock:
                    self._last_error = str(err)
                raise ValueError(str(err))
        else:
            if self._measure_pose and self._pose_provider is not None:
                self.pose_metrics = PoseMetrics(session_id, LIVE_CAPTURE_FPS, self._backlog.capacity)
            with self._state_lock:
                if not self._running or self._epoch != epoch:
                    raise RuntimeError("Camera session stopped during startup.")
                if record_trial:
                    self._recorder = TrialRecorder(Path(recording_dir) / f"{session_id}.mkv", LIVE_CAPTURE_FPS)
                if comparison:
                    self._comparison_recorder = ComparisonVideoRecorder(
                        self._comparison_video_dir, session_id, LIVE_CAPTURE_FPS
                    )
                self._capture_thread = threading.Thread(
                    target=self._camera_reader_loop,
                    args=(session_id, epoch, camera_index, self._recorder, self._comparison_recorder),
                    daemon=True,
                    name="m2-capture-reader",
                )
                self._capture_thread.start()
            self._capture_open_event.wait(timeout=3.0)
            if self._capture_open_error is not None:
                err = self._capture_open_error
                self.stop_session(wait_timeout=1.0)
                with self._state_lock:
                    self._last_error = str(err)
                raise ValueError(str(err))
            self._pose_thread = threading.Thread(
                target=self._pose_consumer_loop,
                args=(session_id, epoch),
                daemon=True,
                name="m2-pose-seg",
            )
            self._pose_thread.start()
        self._emit(
            "session_started",
            {
                "source": "video" if video_path else f"camera:{camera_index}",
                "config": asdict(self.config),
            },
        )
        return session_id

    def feed_step(
        self,
        timestamp: float,
        arms: list[str | None],
        frame: np.ndarray | None = None,
    ) -> list[dict[str, Any]]:
        # Serialize the manual utterance marker with pose observations. No thresholds change.
        with self._state_lock:
            return self._feed_step(timestamp, arms, frame)

    def finish_utterance(self, session_id: str, utterance_id: str) -> str:
        """Close an idle utterance through the FIFO, without stopping capture."""
        with self._state_lock:
            if session_id != self._session_id:
                raise ValueError("Phiên ký đã thay đổi.")
            if utterance_id in self._closed_utterances:
                return utterance_id
            if not self._running or self._draining:
                raise ValueError("Đang hoàn tất phiên ký. Hãy chờ kết quả nhận dạng.")
            if utterance_id != str(self._utterance_id):
                raise ValueError("Lượt này đang được hoàn tất. Hãy chờ kết quả.")
            if self._segmenter.state in ("CAPTURING", "END_PENDING"):
                raise ValueError("Hãy buông hai tay để hoàn tất ký hiệu đang ghi trước khi kết thúc câu.")
            if not self._utterance_segment_count:
                raise ValueError("Chưa có ký hiệu hoàn tất trong lượt này.")
            self._last_manual_utterance_end = self._utterance_rest._last_timestamp or 0.0
            self._enqueue_work({"kind": "utterance_end", "utterance_id": utterance_id,
                                "timestamp": self._last_manual_utterance_end,
                                "reason": "manual"})
            self._utterance_id += 1
            self._utterance_segment_count = 0
            self._utterance_rest = _UtteranceRestTimer(self.config)
            return utterance_id

    def _feed_step(
        self,
        timestamp: float,
        arms: list[str | None],
        frame: np.ndarray | None = None,
    ) -> list[dict[str, Any]]:
        """Feed one strictly-increasing timestamped observation into M1 Segmenter."""
        if not self._running:
            return []
        if frame is not None:
            self._ring.append(timestamp, frame)
            with self._frame_lock:
                self._latest_frame = frame

        prev_state = self._segmenter.state
        segmenter_events = self._segmenter.feed(timestamp, arms)
        with self._state_lock:
            self._arms = list(arms)
            new_state = self._segmenter.state

        # M1 owns segment boundaries. M2 owns utterance IDs and the pause-aware rest clock.
        events = [
            self._handle_segmenter_event(ev)
            for ev in segmenter_events
            if ev.get("type") != "utterance_end"
            # A loss may cross its grace limit after the user manually closed its turn.
            and (ev.get("type") != "onset_dropped"
                 or ev["onset_started_at"] > self._last_manual_utterance_end)
        ]
        if self._utterance_rest.observe(timestamp, arms) and self._utterance_segment_count:
            ended = {
                "type": "utterance_end",
                "utterance_id": str(self._utterance_id),
                "timestamp": timestamp,
            }
            self._enqueue_work({"kind": "utterance_end", **ended})
            self._utterance_id += 1
            self._utterance_segment_count = 0
            events.append(ended)

        now = time.perf_counter()
        if new_state != prev_state or (now - self._last_status_emit) >= 0.25:
            self._last_status_emit = now
            self._emit(
                "status",
                {
                    "segmenter_state": new_state,
                    "rest_remaining_seconds": self._rest_remaining(),
                    "arms": list(arms),
                    "timestamp": timestamp,
                    "queue_depth": self._pending_segments,
                    "capture_fps": round(self._capture_fps, 1),
                    "pose_fps": round(self._pose_fps, 1),
                    **self._pose_limit.settings(),
                    **self._backlog.status(self._pose_frames),
                },
            )

        return events

    def _handle_segmenter_event(self, ev: dict[str, Any]) -> dict[str, Any]:
        ev = {**ev, "utterance_id": str(self._utterance_id)}
        status = ev.get("status")
        if status == "complete":
            frames, timestamps = self._ring.slice(ev["start"], ev["end"])
            if not frames:
                incomplete = {**ev, "status": "incomplete", "reason": "empty_buffer_slice"}
                with self._state_lock:
                    self._incomplete_events.append(incomplete)
                self._emit("segment_incomplete", {"segment": incomplete})
                return ev

            self._emit("segment_complete", {"segment": ev, "frame_count": len(frames)})
            queued = self._enqueue_work(
                {
                    "kind": "segment",
                    "session_id": self._session_id,
                    "segment": ev,
                    "frames": frames,
                    "timestamps": timestamps,
                    "target_seq": self._last_streamed_seq,
                    "enqueued_at": time.perf_counter(),
                }
            )
            self._utterance_segment_count += int(queued)
        elif status == "incomplete":
            with self._state_lock:
                self._incomplete_events.append(ev)
            self._emit("segment_incomplete", {"segment": ev})
        return ev

    def _enqueue_work(self, item: dict[str, Any]) -> bool:
        if item.get("kind") == "segment":
            with self._state_lock:
                if self._pending_segments >= self._max_queue_size:
                    seg = {**item["segment"], "status": "incomplete", "reason": "queue_overflow"}
                    self._incomplete_events.append(seg)
                    overflow = seg
                else:
                    self._pending_segments += 1
                    overflow = None
            if overflow is not None:
                self._emit("segment_incomplete", {"segment": overflow})
                return False
        self._work_queue.put_nowait(item)
        return True

    def stop_session(self, wait_timeout: float = 120.0, *, comparison_id: str | None = None) -> dict[str, Any]:
        """Stop capturing, mark open movement incomplete, drain already-completed segments, keep history."""
        with self._state_lock:
            if comparison_id is not None and (not self._comparison or self._session_id != comparison_id):
                raise ValueError("Phiên ký đã thay đổi.")
            if comparison_id is not None and self._draining:
                raise ValueError("Đang hoàn tất phiên ký.")
            if not self._running:
                return self.snapshot()
            self._running = False
            self._draining = True
            self._stop_event.set()
            capture_thread = self._capture_thread
            pose_thread = self._pose_thread
            worker_thread = self._worker_thread
            recorder = self._recorder
            comparison_recorder = self._comparison_recorder

        with self._pose_cond:
            self._pose_frames.clear()
            if self.pose_metrics is not None:
                self.pose_metrics.discard_pending()
            self._pose_cond.notify_all()

        if capture_thread is not None and capture_thread.is_alive() and capture_thread is not threading.current_thread():
            capture_thread.join(timeout=5.0)
        if pose_thread is not None and pose_thread.is_alive() and pose_thread is not threading.current_thread():
            pose_thread.join(timeout=5.0)

        if recorder is not None:
            if capture_thread is not None and capture_thread.is_alive():
                recorder.fail("Camera capture did not finish cleanly.")
            recorder.close()
        if comparison_recorder is not None:
            if capture_thread is not None and capture_thread.is_alive():
                comparison_recorder.fail("Camera capture did not finish cleanly.")
            comparison_recorder.close()

        # Mark any open movement incomplete (end_of_file), keeping already-queued completed segments.
        for ev in self._segmenter.finish():
            self._handle_segmenter_event(ev)

        # Push deterministic end sentinel so FIFO worker drains all queued segments first.
        self._work_queue.put({"kind": "session_end", "timestamp": self._segmenter.last or 0.0})

        if worker_thread is not None and worker_thread.is_alive() and worker_thread is not threading.current_thread():
            worker_thread.join(timeout=wait_timeout)
        if worker_thread is not None and worker_thread.is_alive():
            threading.Thread(
                target=self._wait_for_recognition_stop,
                args=(worker_thread, recorder, comparison_recorder),
                name="m2-stop-drain",
                daemon=True,
            ).start()
            return self.snapshot()
        return self._complete_stop(recorder, comparison_recorder)

    def _wait_for_recognition_stop(self, worker_thread, recorder, comparison_recorder=None) -> None:
        worker_thread.join()
        self._complete_stop(recorder, comparison_recorder)

    def _complete_stop(self, recorder, comparison_recorder=None) -> dict[str, Any]:
        with self._state_lock:
            epoch = self._epoch
            session_id = self._session_id
            _log_memory(session_id, "drained")
            self._ring.clear()
            if recorder is None and comparison_recorder is None:
                _release_memory(session_id)
            self._recording_pending = recorder is not None
            self._trial_recording = {"pending": True} if recorder is not None else None
            self._recorder = None
            self._comparison_video = (
                {"session_id": session_id, "status": "pending"} if comparison_recorder is not None else None
            )
            self._comparison_recorder = None
            self._draining = False
            self._capture_thread = None
            self._pose_thread = None
            self._worker_thread = None
            snapshot = self.snapshot()
            metrics = self.pose_metrics
            self._emit("session_stopped", {"snapshot": snapshot})

        if recorder is not None:
            threading.Thread(target=self._export_recording, args=(recorder, epoch, snapshot, metrics),
                             name="m2-recording-export", daemon=True).start()
        if comparison_recorder is not None and session_id is not None:
            threading.Thread(
                target=self._export_comparison_video,
                args=(comparison_recorder, epoch, session_id),
                name="m2-comparison-video-export",
                daemon=True,
            ).start()
        return snapshot

    def _export_comparison_video(
        self, comparison_recorder: ComparisonVideoRecorder, epoch: int, session_id: str
    ) -> None:
        try:
            result = comparison_recorder.finish()
        except Exception as error:
            result = {"session_id": session_id, "status": "error", "error": f"Cannot export comparison video: {error}"}
        _release_memory(session_id)
        stale_path: Path | None = None
        with self._state_lock:
            if self._epoch == epoch:
                self._comparison_video = result
            elif result.get("path"):
                stale_path = Path(result["path"])
        if stale_path is not None:
            try:
                stale_path.unlink(missing_ok=True)
            except OSError:
                pass

    def _export_recording(self, recorder, epoch, snapshot, metrics) -> None:
        try:
            result = recorder.finish()
        except Exception as error:
            result = {"error": f"Cannot save trial recording: {error}"}
        if result.get("video"):
            try:
                save_trial(result["video"], snapshot, metrics.report(False) if metrics else {})
            except Exception as error:
                result["log_error"] = str(error)
        _release_memory(snapshot["session_id"])
        with self._state_lock:
            self._recording_pending = False
            if self._epoch == epoch:
                self._trial_recording = result

    def _discover_linux_video_nodes(self) -> tuple[list[int], list[str]]:
        dev_dir = Path("/dev")
        if not dev_dir.is_dir():
            return [], []
        indices: list[int] = []
        nodes: list[str] = []
        for entry in sorted(dev_dir.glob("video*")):
            suffix = entry.name[5:]
            if suffix.isdigit():
                idx = int(suffix)
                if 0 <= idx <= 9:
                    indices.append(idx)
                    nodes.append(str(entry))
        return indices, nodes

    def _open_capture(self, camera_index: int, video_path: str | None) -> cv2.VideoCapture:
        if video_path:
            cap = cv2.VideoCapture(str(video_path))
            if not cap.isOpened():
                raise ValueError(f"Cannot open video source: {video_path}")
            return cap
        if platform.system() == "Windows":
            cap = cv2.VideoCapture(camera_index, cv2.CAP_DSHOW)
            if cap.isOpened():
                return cap
            cap.release()
        if platform.system() == "Linux":
            dev_indices, usb_nodes = self._discover_linux_video_nodes()
            candidates: list[int] = []
            for idx in (int(camera_index), 0, 1, 2, 3, *dev_indices):
                if idx >= 0 and idx not in candidates:
                    candidates.append(idx)
            v4l2_backend = getattr(cv2, "CAP_V4L2", None)
            backends: tuple[int | None, ...] = (v4l2_backend, None) if v4l2_backend is not None else (None,)
            for idx in candidates:
                for backend in backends:
                    cap = cv2.VideoCapture(idx, backend) if backend is not None else cv2.VideoCapture(idx)
                    if not cap.isOpened():
                        cap.release()
                        continue
                    cap.set(cv2.CAP_PROP_FRAME_WIDTH, 640)
                    cap.set(cv2.CAP_PROP_FRAME_HEIGHT, 480)
                    ok, frame = cap.read()
                    if ok and frame is not None and getattr(frame, "size", 0) > 0:
                        with self._frame_lock:
                            self._latest_frame = frame.copy()
                        return cap
                    cap.release()
            if not usb_nodes:
                raise ValueError(
                    "Không tìm thấy USB camera trên Pi (/dev/video0..9 trống) — hãy kiểm tra cáp USB camera."
                )
            raise ValueError(
                f"Không mở được USB camera trên Pi (đã thử V4L2 index {candidates}; thiết bị hiện có: {usb_nodes})."
            )
        cap = cv2.VideoCapture(camera_index)
        if not cap.isOpened():
            raise ValueError(f"Cannot open camera index {camera_index}")
        return cap

    @contextmanager
    def _pose_context(self, session_id: str):
        if self._pose_provider is not None:
            if self._on_capture_start is not None:
                try:
                    self._on_capture_start(session_id)
                except Exception as exc:
                    msg = f"Không kết nối được Vision Backend ({exc}) — đang hiển thị Camera trực tiếp."
                    with self._state_lock:
                        self._last_error = msg
                    self._emit("error", {"message": msg})
            accepts_stream = _accepts_kwargs(self._pose_provider, ("ts", "seq", "run_hands"))
            accepts_timing = _accepts_kwargs(self._pose_provider, ("timing",))

            def _remote_pose(
                bgr: np.ndarray,
                *,
                ts: float | None = None,
                seq: int | None = None,
                run_hands: bool = False,
                timing: dict[str, Any] | None = None,
            ) -> tuple[list[list[float]], list[float]]:
                if accepts_stream:
                    delay, lost = self._pose_limit.simulate(ts) if ts is not None else (0., False)
                    if delay and self._stop_event.wait(delay):
                        raise InterruptedError("Session stopped")
                    return self._pose_provider(
                        bgr,
                        session_id,
                        ts=ts,
                        seq=seq,
                        run_hands=run_hands,
                        **({"simulate_loss": True} if lost else {}),
                        **({"timing": timing} if accepts_timing and timing is not None else {}),
                    )
                return self._pose_provider(bgr, session_id)

            yield _remote_pose
            return
        import mediapipe as mp

        with mp.solutions.pose.Pose(model_complexity=1, smooth_landmarks=False) as pose_model:
            def _local_pose(bgr: np.ndarray, **_kwargs: Any) -> tuple[list[list[float]], list[float]]:
                rgb = cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB)
                rgb.flags.writeable = False
                pose_res = pose_model.process(rgb)
                return extract_pose_8(pose_res)

            yield _local_pose

    def _estimate_arm_states(
        self,
        estimate_pose: Callable[..., tuple[list[list[float]], list[float]]],
        bgr: np.ndarray,
        last_pose_err_emit: float,
        *,
        epoch: int,
        ts: float | None = None,
        seq: int | None = None,
        run_hands: bool = False,
        metrics: PoseMetrics | None = None,
        timing: dict[str, Any] | None = None,
    ) -> tuple[list[str | None] | None, float]:
        try:
            pose = estimate_pose(bgr, ts=ts, seq=seq, run_hands=run_hands, timing=timing)
        except Exception as exc:
            pose = exc
        return self._pose_arm_states(
            pose, last_pose_err_emit, epoch=epoch, seq=seq,
            run_hands=run_hands, metrics=metrics, timing=timing,
        )

    def _pose_arm_states(
        self,
        result: tuple[list[list[float]], list[float]] | Exception,
        last_pose_err_emit: float,
        *,
        epoch: int,
        seq: int | None,
        run_hands: bool,
        metrics: PoseMetrics | None,
        timing: dict[str, Any] | None,
    ) -> tuple[list[str | None] | None, float]:
        pose_error: Exception | None = None
        try:
            if isinstance(result, Exception):
                raise result
            arms = arm_states(result[0], result[1], self.config)
            if self._segmenter_type is PhaseSegmenter:
                if len(result) != 3:
                    raise RuntimeError("Missing front_dtw_v1 phases in Vision Backend response")
                arms = PhaseArms(arms, result[2])
        except Exception as exc:
            pose_error = exc
            arms = [None, None]

        if metrics is not None and timing is not None:
            timing["ok"] = pose_error is None
            timing["hands_requested"] = run_hands or self._segmenter_type is PhaseSegmenter
            metrics.finish(timing)

        emit_cleared = False
        err_msg: str | None = None
        next_emit = last_pose_err_emit
        with self._state_lock:
            # A slow response can arrive after Stop or after the next session starts.
            if not self._running or epoch != self._epoch:
                return None, last_pose_err_emit
            if pose_error is None:
                self._consecutive_pose_errors = 0
                if seq is not None:
                    self._last_streamed_seq = int(seq)
                if self._last_error and "Vision Backend" in self._last_error:
                    self._last_error = None
                    emit_cleared = True
            else:
                self._consecutive_pose_errors += 1
                now_err = time.perf_counter()
                if (
                    self._consecutive_pose_errors >= 3
                    and now_err - last_pose_err_emit >= 5.0
                ):
                    err_lower = str(pose_error).lower()
                    if (
                        "timed out" in err_lower
                        or "timeout" in err_lower
                        or "timeout" in type(pose_error).__name__.lower()
                    ):
                        err_msg = (
                            "Vision Backend trên Laptop phản hồi chậm "
                            f"({pose_error}) — kiểm tra Wi-Fi hoặc cửa sổ Vision Backend."
                        )
                    else:
                        err_msg = (
                            "Không kết nối được Vision Backend trên Laptop "
                            f"— kiểm tra Vision Backend & Firewall cổng 8767 ({pose_error})."
                        )
                    self._last_error = err_msg
                    next_emit = now_err

        if emit_cleared:
            self._emit("error_cleared", {})
        elif err_msg is not None:
            self._emit("error", {"message": err_msg})
        return arms, next_emit

    def _camera_reader_loop(
        self,
        session_id: str,
        epoch: int,
        camera_index: int,
        recorder: TrialRecorder | None = None,
        comparison_recorder: ComparisonVideoRecorder | None = None,
    ) -> None:
        cap = None
        metrics = self.pose_metrics
        try:
            cap = self._open_capture(camera_index, None)
            self._capture_open_event.set()
            cap.set(cv2.CAP_PROP_FRAME_WIDTH, 640)
            cap.set(cv2.CAP_PROP_FRAME_HEIGHT, 480)
            cap.set(cv2.CAP_PROP_FPS, LIVE_CAPTURE_FPS)
            buf_prop = getattr(cv2, "CAP_PROP_BUFFERSIZE", None)
            if buf_prop is not None:
                try:
                    cap.set(buf_prop, 1)
                except Exception:
                    pass

            t0 = self._camera_origin = time.perf_counter()
            last_ts = -1.0
            sequence = 0
            fps_window: deque[float] = deque(maxlen=40)
            target_interval = 1.0 / LIVE_CAPTURE_FPS

            while not self._stop_event.is_set():
                if epoch != self._epoch:
                    break

                loop_start = time.perf_counter()
                ok, bgr = cap.read()
                if self._stop_event.is_set() or epoch != self._epoch:
                    break
                if not ok:
                    time.sleep(0.01)
                    continue

                now = time.perf_counter()
                ts = now - t0
                if ts <= last_ts:
                    ts = last_ts + 1e-4
                last_ts = ts

                self._ring.append(ts, bgr)
                if recorder is not None:
                    recorder.offer(ts, bgr)
                if comparison_recorder is not None:
                    comparison_recorder.offer(ts, bgr)
                with self._frame_lock:
                    self._latest_frame = bgr.copy()

                fps_window.append(now)
                if len(fps_window) >= 2 and fps_window[-1] > fps_window[0]:
                    self._capture_fps = (len(fps_window) - 1) / (fps_window[-1] - fps_window[0])

                with self._pose_cond:
                    if self._stop_event.is_set() or epoch != self._epoch:
                        break
                    if self._pose_limit.accept(ts):
                        sequence += 1
                        self._backlog.append(self._pose_frames, (sequence, ts, bgr), metrics)
                        if metrics is not None:
                            metrics.capture(sequence, now)
                        self._pose_cond.notify_all()

                remaining = target_interval - (time.perf_counter() - loop_start)
                if remaining > 0.002:
                    self._stop_event.wait(remaining)
        except Exception as error:
            if not self._capture_open_event.is_set():
                self._capture_open_error = error
                self._capture_open_event.set()
            with self._state_lock:
                self._last_error = str(error)
            self._emit("error", {"message": str(error)})
            if recorder is not None:
                recorder.fail(f"Camera capture failed: {error}")
            if comparison_recorder is not None:
                comparison_recorder.fail(f"Camera capture failed: {error}")
        finally:
            if recorder is not None:
                recorder.close()
            if comparison_recorder is not None:
                comparison_recorder.close()
            if cap is not None:
                cap.release()
            if metrics is not None:
                metrics.stop_capture()
            with self._pose_cond:
                self._pose_cond.notify_all()
            if self._running and epoch == self._epoch and self._capture_open_error is None:
                threading.Thread(target=self.stop_session, daemon=True, name="m2-auto-stop").start()

    def _pose_consumer_loop(self, session_id: str, epoch: int) -> None:
        metrics = self.pose_metrics
        try:
            if self._pipelined_pose_client is not None:
                self._pipelined_pose_loop(self._pipelined_pose_client, session_id, epoch, metrics)
                return
            fps_window: deque[float] = deque(maxlen=30)
            observed_limit = self._pose_limit
            last_pose_err_emit = -10.0

            with self._pose_context(session_id) as estimate_pose:
                while True:
                    with self._pose_cond:
                        self._pose_cond.wait_for(
                            lambda: self._stop_event.is_set()
                            or epoch != self._epoch
                            or bool(self._pose_frames)
                        )
                        if self._stop_event.is_set() or epoch != self._epoch:
                            return
                        now = (time.perf_counter() - self._camera_origin
                               if self._camera_origin is not None else self._pose_frames[-1][1])
                        pending = self._backlog.take(self._pose_frames, now, metrics)
                        if pending is None:
                            continue
                        sequence, ts, bgr = pending
                        timing = metrics.dequeue(sequence) if metrics is not None else None
                        self._pose_cond.notify_all()

                    with self._state_lock:
                        want_hands = (
                            self._segmenter.state in ("CAPTURING", "END_PENDING")
                            or self._segmenter.onset_since is not None
                        )
                    arms, last_pose_err_emit = self._estimate_arm_states(
                        estimate_pose,
                        bgr,
                        last_pose_err_emit,
                        epoch=epoch,
                        ts=ts,
                        seq=sequence,
                        run_hands=want_hands,
                        metrics=metrics,
                        timing=timing,
                    )
                    if arms is None:
                        return
                    if observed_limit is not self._pose_limit:
                        fps_window.clear()
                        observed_limit = self._pose_limit
                        self._pose_fps = 0.0
                    now = time.perf_counter()
                    fps_window.append(now)
                    if len(fps_window) >= 2 and fps_window[-1] > fps_window[0]:
                        self._pose_fps = (len(fps_window) - 1) / (fps_window[-1] - fps_window[0])

                    self.feed_step(ts, arms, frame=None)
        except Exception as error:
            with self._state_lock:
                if not self._running or epoch != self._epoch:
                    return
                self._last_error = str(error)
            self._emit("error", {"message": str(error)})

    def _pipelined_pose_loop(
        self, client: RemotePoseClient, session_id: str, epoch: int, metrics: PoseMetrics | None,
    ) -> None:
        pending: deque[_PendingPose] = deque()
        fps_window: deque[float] = deque(maxlen=30)
        last_pose_err_emit = -10.0

        def active() -> bool:
            return not self._stop_event.is_set() and epoch == self._epoch

        def apply(
            request: _PendingPose, result: tuple[list[list[float]], list[float]] | Exception,
        ) -> None:
            nonlocal last_pose_err_emit
            with self._state_lock:
                # Keep the epoch check and the feed atomic across Stop/Start.
                arms, last_pose_err_emit = self._pose_arm_states(
                    result, last_pose_err_emit, epoch=epoch, seq=request.seq,
                    run_hands=request.run_hands, metrics=metrics, timing=request.timing,
                )
                if arms is not None:
                    now = time.perf_counter()
                    fps_window.append(now)
                    if len(fps_window) > 1 and now > fps_window[0]:
                        self._pose_fps = (len(fps_window) - 1) / (now - fps_window[0])
                    self._feed_step(request.timestamp, arms, frame=None)

        try:
            # Reuse the session reset before streaming. Camera replay still uses the single-request path.
            with self._pose_context(session_id):
                while active():
                    failure = None
                    if pending:
                        oldest = pending[0]
                        with self._pose_cond:
                            can_send = len(pending) < 2 and bool(self._pose_frames)
                        # Poll first when a frame can go out now, so an already-ready
                        # pose can update the Hands decision. Otherwise wait briefly.
                        wait_seconds = 0.005 if len(pending) < 2 else 0.05
                        if can_send:
                            wait_seconds = 0
                        try:
                            result = client.receive_pose(
                                session_id, oldest.seq, oldest.deadline, oldest.timing,
                                wait_seconds=wait_seconds,
                            )
                        except Exception as error:
                            failure = error
                        else:
                            if result is not None:
                                apply(pending.popleft(), result)
                                continue
                            if not can_send:
                                continue

                    if failure is None:
                        with self._pose_cond:
                            if not pending:
                                self._pose_cond.wait_for(lambda: not active() or bool(self._pose_frames))
                            if not active():
                                break
                            now = (time.perf_counter() - self._camera_origin
                                   if self._camera_origin is not None else self._pose_frames[-1][1])
                            next_frame = self._backlog.take(self._pose_frames, now, metrics)
                            if next_frame is None:
                                continue
                            seq, timestamp, bgr = next_frame
                            timing = metrics.dequeue(seq) if metrics is not None else None
                            self._pose_cond.notify_all()
                        with self._state_lock:
                            run_hands = (
                                self._segmenter.state in ("CAPTURING", "END_PENDING")
                                or self._segmenter.onset_since is not None
                            )
                        request = _PendingPose(seq, timestamp, run_hands, timing)
                        pending.append(request)
                        try:
                            request.deadline = client.send_pose_frame(
                                bgr, session_id, ts=timestamp, seq=seq, run_hands=run_hands,
                                simulate_loss=self._pose_limit.simulate(timestamp)[1], timing=timing,
                            )
                        except Exception as error:
                            failure = error
                        else:
                            if metrics is not None:
                                metrics.submitted(len(pending))

                    if failure is not None:
                        # Close before sending again. Later replies on this socket
                        # can no longer be matched reliably after a failed exchange.
                        client.disconnect_pose_socket(session_id)
                        while pending and active():
                            apply(pending.popleft(), failure)
        finally:
            if metrics is not None:
                for request in pending:
                    metrics.discard_in_flight(request.timing)
            client.disconnect_pose_socket(session_id)

    def _capture_loop(
        self,
        session_id: str,
        epoch: int,
        camera_index: int,
        video_path: str | None,
        realtime_video: bool,
        comparison_recorder: ComparisonVideoRecorder | None = None,
    ) -> None:
        cap = None
        try:
            cap = self._open_capture(camera_index, video_path)
            self._capture_open_event.set()
            if not video_path:
                cap.set(cv2.CAP_PROP_FRAME_WIDTH, 640)
                cap.set(cv2.CAP_PROP_FRAME_HEIGHT, 480)
                cap.set(cv2.CAP_PROP_FPS, LIVE_CAPTURE_FPS)

            recorded_timestamps = None
            if video_path:
                timestamps_path = Path(video_path).with_suffix(".timestamps.json")
                if timestamps_path.is_file():
                    recorded_timestamps = json.loads(timestamps_path.read_text(encoding="utf-8"))
                    if (
                        not isinstance(recorded_timestamps, list) or not recorded_timestamps
                        or any(not math.isfinite(ts) or ts < 0 for ts in recorded_timestamps)
                        or any(a >= b for a, b in zip(recorded_timestamps, recorded_timestamps[1:]))
                    ):
                        raise ValueError("Invalid recorded frame timestamps.")

            video_fps = cap.get(cv2.CAP_PROP_FPS)
            if not np.isfinite(video_fps) or video_fps <= 0:
                video_fps = 30.0

            t0 = time.perf_counter()
            last_ts = -1.0
            fps_window: deque[float] = deque(maxlen=30)

            with self._pose_context(session_id) as estimate_pose:
                frame_idx = 0
                last_pose_err_emit = -10.0
                while not self._stop_event.is_set():
                    ok, bgr = cap.read()
                    if not ok:
                        if video_path:
                            if recorded_timestamps is not None and frame_idx != len(recorded_timestamps):
                                raise ValueError("Recording ended before all timestamped frames were read.")
                            break
                        time.sleep(0.01)
                        continue

                    with self._frame_lock:
                        self._latest_frame = bgr.copy()

                    now = time.perf_counter()
                    fps_window.append(now)
                    if len(fps_window) >= 2 and fps_window[-1] > fps_window[0]:
                        self._capture_fps = (len(fps_window) - 1) / (fps_window[-1] - fps_window[0])

                    if recorded_timestamps is not None:
                        if frame_idx >= len(recorded_timestamps):
                            raise ValueError("Recording has more frames than timestamps.")
                        ts = recorded_timestamps[frame_idx]
                    elif video_path:
                        pos_msec = cap.get(cv2.CAP_PROP_POS_MSEC)
                        ts = (pos_msec / 1000.0) if (np.isfinite(pos_msec) and pos_msec >= 0) else (frame_idx / video_fps)
                        if ts <= last_ts:
                            ts = last_ts + (1.0 / video_fps)
                    else:
                        ts = now - t0
                        if ts <= last_ts:
                            ts = last_ts + 1e-4
                    last_ts = ts
                    frame_idx += 1
                    if comparison_recorder is not None:
                        comparison_recorder.offer(ts, bgr)

                    with self._state_lock:
                        want_hands = (
                            self._segmenter.state in ("CAPTURING", "END_PENDING")
                            or self._segmenter.onset_since is not None
                        )
                    arms, last_pose_err_emit = self._estimate_arm_states(
                        estimate_pose,
                        bgr,
                        last_pose_err_emit,
                        epoch=epoch,
                        ts=ts,
                        seq=frame_idx,
                        run_hands=want_hands,
                    )
                    if arms is None:
                        return
                    self._pose_fps = self._capture_fps

                    self.feed_step(ts, arms, frame=bgr)

                    if video_path and realtime_video:
                        target_wall = t0 + ts
                        sleep_s = target_wall - time.perf_counter()
                        if sleep_s > 0:
                            time.sleep(min(sleep_s, 0.1))
        except Exception as error:
            if not self._capture_open_event.is_set():
                self._capture_open_error = error
                self._capture_open_event.set()
            with self._state_lock:
                self._last_error = str(error)
            self._emit("error", {"message": str(error)})
            if comparison_recorder is not None:
                comparison_recorder.fail(f"Camera capture failed: {error}")
        finally:
            if comparison_recorder is not None:
                comparison_recorder.close()
            if cap is not None:
                cap.release()
            # Ensure failed or finished capture loops never leave a zombie running=True session.
            if self._running and epoch == self._epoch and self._capture_open_error is None:
                threading.Thread(target=self.stop_session, daemon=True, name="m2-auto-stop").start()

    def _finalize_utterance(self, utterance_id: str, timestamp: float, reason: str) -> None:
        with self._state_lock:
            if utterance_id in self._closed_utterances:
                return
            items = self._pending_utterance_items.pop(utterance_id, [])
            if not items:
                return
            self._closed_utterances.add(utterance_id)
            utterance = {
                "utterance_id": utterance_id,
                "revision": 1,
                "reason": reason,
                "timestamp": timestamp,
                "raw_glosses": [item["raw"]["top1_label"] for item in items],
                "segments": items,
                "revised_glosses": None,
                "vietnamese_sentence": None,
            }
            self._utterances.append(utterance)
            self._emit("utterance_ready", {"utterance": utterance})

    def _worker_loop(self, session_id: str, epoch: int) -> None:
        while True:
            item = self._work_queue.get()
            kind = item.get("kind")
            try:
                if kind == "segment":
                    seg = item["segment"]
                    if self._classifier_accepts_stream:
                        pred = self._classifier_fn(
                            item["frames"],
                            item["timestamps"],
                            session_id=item.get("session_id"),
                            start=seg["start"],
                            end=seg["end"],
                            target_seq=item.get("target_seq"),
                        )
                    else:
                        pred = self._classifier_fn(item["frames"], item["timestamps"])
                    with self._state_lock:
                        recovered = (self._last_error or "").startswith("Classifier error:")
                        if recovered:
                            self._last_error = None
                    if recovered:
                        self._emit("error_cleared", {"source": "classifier"})
                    end_to_display = time.perf_counter() - item["enqueued_at"]
                    timing_info: dict[str, Any] = {
                        "preprocessing_seconds": pred.get("preprocessing_seconds", 0.0),
                        "inference_seconds": pred.get("inference_seconds", 0.0),
                        "network_seconds": pred.get("network_seconds", 0.0),
                        "queue_and_classify_seconds": end_to_display,
                        "streaming_used": bool(pred.get("streaming_used", False)),
                    }
                    if self._camera_origin is not None:
                        timing_info["segment_end_to_result_seconds"] = (
                            time.perf_counter() - self._camera_origin - seg["end"])
                    if "catchup_hands_frames" in pred:
                        timing_info["catchup_hands_frames"] = int(pred["catchup_hands_frames"])
                    if "inference_backend" in pred:
                        timing_info["inference_backend"] = pred["inference_backend"]
                    crop_rescue = pred.get("crop_rescue")
                    if pred.get("rejection_reason"):
                        quality = dict(pred["quality"])
                        for key in ("top1_label", "top1_id", "confidence"):
                            if key in pred:
                                quality.setdefault(key, pred[key])
                        rejected = {**seg, "status": "rejected", "reason": pred["rejection_reason"],
                                    "quality": quality, "timing": timing_info, "crop_rescue": crop_rescue}
                        with self._state_lock:
                            self._incomplete_events.append(rejected)
                            # Do not leave a countdown for a rejected-only turn, or
                            # decrement a later turn when the FIFO is behind capture.
                            if seg["utterance_id"] == str(self._utterance_id):
                                self._utterance_segment_count -= 1
                        self._emit("segment_rejected", {"segment": rejected})
                        continue
                    record = {
                        "segment_id": seg["segment_id"],
                        "utterance_id": seg["utterance_id"],
                        "start": seg["start"],
                        "movement_start": seg["movement_start"],
                        "movement_end": seg["movement_end"],
                        "end": seg["end"],
                        "raw": {
                            "top1_label": pred["top1_label"],
                            "top1_id": pred["top1_id"],
                            "confidence": pred["confidence"],
                            "low_confidence": pred["low_confidence"],
                            "top5": pred["top5"],
                        },
                        "timing": timing_info,
                        "crop_rescue": crop_rescue,
                        "executor": pred.get("inference_executor", "local"),
                        "source_frames": pred.get("source_frames", len(item["frames"])),
                    }
                    if "c1_lexical_v1" in pred:
                        record["raw"]["c1_lexical_v1"] = pred["c1_lexical_v1"]
                    if "landmark_payload_bytes" in pred:
                        record["landmark_payload_bytes"] = pred["landmark_payload_bytes"]
                    if pred.get("quality"):
                        record["quality"] = pred["quality"]
                    with self._state_lock:
                        self._glosses.append(record)
                        self._pending_utterance_items.setdefault(seg["utterance_id"], []).append(record)
                    self._emit("gloss_result", {"gloss": record})

                elif kind == "utterance_end":
                    self._finalize_utterance(item["utterance_id"], item["timestamp"], reason=item.get("reason", "utterance_rest"))

                elif kind == "session_end":
                    # Flush any remaining open utterance(s) that already have completed segments.
                    with self._state_lock:
                        remaining_ids = sorted(self._pending_utterance_items.keys(), key=lambda x: int(x))
                    for uid in remaining_ids:
                        self._finalize_utterance(uid, item.get("timestamp", 0.0), reason="session_stop")
                    if self._comparison and self.lite_sentence_bank is not None:
                        with self._state_lock:
                            self._lite_match = self.lite_sentence_bank.match(self._glosses + self._incomplete_events)
                    break
            except ExtractionUnavailable:
                # A per-attempt failure belongs in the segment history, not
                # the sticky connection status used by the kiosk and LED.
                failed = {**item["segment"], "status": "incomplete", "reason": "vision_request_failed"}
                with self._state_lock:
                    self._incomplete_events.append(failed)
                    if failed["utterance_id"] == str(self._utterance_id):
                        self._utterance_segment_count -= 1
                self._emit("segment_incomplete", {"segment": failed})
            except Exception as error:
                with self._state_lock:
                    self._last_error = f"Classifier error: {error}"
                self._emit("error", {"message": f"Classifier error: {error}", "segment": item.get("segment")})
            finally:
                if kind == "segment":
                    with self._state_lock:
                        self._pending_segments = max(0, self._pending_segments - 1)
                self._work_queue.task_done()
