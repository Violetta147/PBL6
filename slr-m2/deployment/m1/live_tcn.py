"""Streaming front_dtw_v1 inference on the Vision host. One history per pose socket."""
from collections import deque
from functools import lru_cache
import hashlib
import math
from statistics import median
from pathlib import Path

import numpy as np

from deployment.m1.front_dtw_v1.features import stream_features
from deployment.m1.segmenter import Config, ONSET_RECOVERY_SECONDS


FPS, HISTORY, LOOKAHEAD = 25, 57, 5
GRAPH = Path(__file__).with_name("front_dtw_v1") / "segmenter.onnx"
GRAPH_SHA = "fa3f17687c0603088894f2879cb9db5f8afcfae46d1c37ea3969594a55cc46cd"
KEYS = ("xy", "usable_mask", "observed_mask", "imputed_mask")


@lru_cache(maxsize=1)
def session():
    import onnxruntime as ort

    graph = GRAPH.read_bytes()
    if hashlib.sha256(graph).hexdigest() != GRAPH_SHA:
        raise ValueError("front_dtw_v1 ONNX checksum mismatch")
    options = ort.SessionOptions()
    # Tiny FP32 temporal convolutions run on the Vision CPU alongside MediaPipe.
    options.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL
    options.intra_op_num_threads = options.inter_op_num_threads = 1
    return ort.InferenceSession(graph, options, providers=["CPUExecutionProvider"])


def tracked(row):
    """Use the same pose-to-hand wrist fallback as AUTO20."""
    mask = row["usable_mask"]
    return mask[:4].all() and (mask[4] or mask[8]) and (mask[5] or mask[29])


class LiveTCN:
    def __init__(self):
        self.model = session()
        self.previous = None
        self.intervals = deque(maxlen=9)
        # Keep an extra sample for the oldest velocity and space for a catch-up batch.
        self.gap = Config().gap
        self.window = deque(maxlen=HISTORY + LOOKAHEAD + 2 + math.ceil(FPS * self.gap))

    def push(self, ts, arrays):
        """Return [source time, phase] ticks. -1 is tracking loss, -2 a delivery gap."""
        if not math.isfinite(ts) or ts < 0 or (self.previous and ts <= self.previous[0]):
            raise ValueError("Expected increasing finite camera timestamps")
        current = (ts, {key: arrays[key][0] for key in KEYS})
        if self.previous is None or ts - self.previous[0] >= self.gap:
            self.window.clear()
            self.intervals.clear()
            self.origin, self.tick = ts, 0
            self.previous = current
        prev_ts, prev = self.previous
        interval = ts - prev_ts
        # Bridge up to one skipped pose plus scheduling jitter, only between
        # reliable endpoints. Do not let an isolated stall set its own limit.
        typical = median(self.intervals) if self.intervals else 1 / FPS
        tolerance = min(.300, max(ONSET_RECOVERY_SECONDS, 2.75 * typical))
        if interval > 0:
            self.intervals.append(interval)
        both_tracked = tracked(prev) and tracked(current[1])
        bridge = interval <= tolerance + 1e-9 and both_tracked
        self.previous = current
        count = 0
        # Nearest neighbour preserves discrete masks and never invents hand shapes.
        while (t := self.origin + self.tick / FPS) <= ts + 1e-9:
            row = prev if t - prev_ts < ts - t else current[1]
            supported = (interval <= ONSET_RECOVERY_SECONDS or bridge or abs(ts - t) < 1e-9)
            # Use the same wrist fallback as AUTO20. A hidden hip is immaterial
            # to the phase model, but a missing signer wrist must pause the clock.
            status = 0 if tracked(row) else -1
            if not supported:
                status = -2 if both_tracked else -1
                row = {k: np.full_like(v, np.nan if k == "xy" else False) for k, v in row.items()}
            self.window.append((t, status, row))
            self.tick += 1
            count += 1
        count = min(count, len(self.window) - LOOKAHEAD)
        if count <= 0:
            return []
        a = {k: np.stack([row[k] for _, _, row in self.window]) for k in KEYS}
        logits = self.model.run(["logits"], {"features": stream_features(a)[None]})[0][0]
        result = []
        for i in range(len(logits) - LOOKAHEAD - count, len(logits) - LOOKAHEAD):
            t, status, _ = self.window[i]
            # Phase argmax is invariant to softmax. The separate onset head cannot split a hold.
            phase = status or (int(logits[i, :4].argmax()) if np.isfinite(logits[i]).all() else -1)
            result.append([t, phase])
        return result
