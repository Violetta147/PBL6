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
    options.intra_op_num_threads = options.inter_op_num_threads = 1
    return ort.InferenceSession(graph, options, providers=["CPUExecutionProvider"])


def tracked(row):
    """Use the same pose-to-hand wrist fallback as AUTO20."""
    mask = row["usable_mask"]
    return mask[:4].all() and (mask[4] or mask[8]) and (mask[5] or mask[29])


def experimental_causal_session(graph, *, lookahead=0):
    """Load only an operator-selected candidate with the existing phase tensor contract."""
    import onnxruntime as ort

    options = ort.SessionOptions()
    options.intra_op_num_threads = options.inter_op_num_threads = 1
    if lookahead not in (0, 1):
        raise ValueError("The experimental phase graph supports zero or one lookahead tick")
    source = graph if isinstance(graph, bytes) else str(graph)
    model = ort.InferenceSession(source, options, providers=["CPUExecutionProvider"])
    inputs, outputs = model.get_inputs(), model.get_outputs()
    if (len(inputs) != 1 or inputs[0].name != "features" or inputs[0].type != "tensor(float)"
            or len(inputs[0].shape) != 3 or inputs[0].shape[-1] != 56
            or len(outputs) != 1 or outputs[0].name != "logits" or outputs[0].type != "tensor(float)"
            or len(outputs[0].shape) != 3 or outputs[0].shape[-1] != 5):
        raise ValueError("Expected causal phase ONNX features[B,T,56] -> logits[B,T,5]")
    # Reject fixed sequence lengths and models with future dependence before serving.
    probe = np.random.default_rng(1).normal(size=(1, 64, 56)).astype(np.float32)
    full = model.run(["logits"], {"features": probe})[0]
    prefix = model.run(["logits"], {"features": probe[:, :32].copy()})[0]
    stable = 32 - lookahead
    if (full.shape != (1, 64, 5) or prefix.shape != (1, 32, 5)
            or not np.isfinite(full).all() or not np.isfinite(prefix).all()
            or not np.allclose(prefix[:, :stable], full[:, :stable], rtol=1e-4, atol=1e-5)):
        raise ValueError("The experimental graph failed the causal prefix check")
    return model


class LiveTCN:
    def __init__(self, *, causal_model=None, causal_lookahead=0):
        self.model = session() if causal_model is None else causal_model
        self.lookahead = LOOKAHEAD if causal_model is None else causal_lookahead
        self.previous = None
        self.intervals = deque(maxlen=9)
        # Keep an extra sample for the oldest velocity and space for a catch-up batch.
        self.gap = Config().gap
        self.window = deque(maxlen=HISTORY + self.lookahead + 2 + math.ceil(FPS * self.gap))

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
        count = min(count, len(self.window) - self.lookahead)
        if count <= 0:
            return []
        a = {k: np.stack([row[k] for _, _, row in self.window]) for k in KEYS}
        logits = self.model.run(["logits"], {"features": stream_features(a)[None]})[0][0]
        result = []
        for i in range(len(logits) - self.lookahead - count, len(logits) - self.lookahead):
            t, status, _ = self.window[i]
            # Phase argmax is invariant to softmax. The separate onset head cannot split a hold.
            phase = status or (int(logits[i, :4].argmax()) if np.isfinite(logits[i]).all() else -1)
            result.append([t, phase])
        return result
