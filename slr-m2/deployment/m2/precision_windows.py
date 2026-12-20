"""Generate the frozen 07b alternate-window evidence from one normalized segment."""
from __future__ import annotations

import numpy as np

from deployment.m2.precision_runtime.outputs.boundary_verification.motion_window import motion_bounds


def available_windows(arrays):
    """The frozen one-sided recipe for inputs that end at the segment boundaries."""
    size = len(arrays["xy"])
    trim = min(max(0, (size - 5) // 2), round(.125 * size))
    dt = np.diff(arrays["timestamps"])
    fps = 1 / np.median(dt[dt > 0]) if (dt > 0).any() else 30
    shift = min(max(1, min(round(.18 * size), round(.14 * fps))), max(0, size - 5))
    points = np.zeros((size, 137, 3), dtype=np.float32)
    points[:, 95:, :2] = np.where(arrays["usable_mask"][:, 8:, None], arrays["xy"][:, 8:], 0.)
    active = motion_bounds(points.reshape(size, -1), 0, size)
    return ((trim, size - trim), (0, size - shift), (shift, size), None, active)


def make_windows(arrays, logits, embedding, top3, forward_windows):
    # Torch is only used on the existing inference worker.
    original = logits.log_softmax(dim=-1).numpy()
    hidden = embedding.numpy()
    hidden = hidden / max(np.linalg.norm(hidden), 1e-10)
    scores = np.repeat(original[None], 6, axis=0)
    valid = np.zeros(6, dtype=bool)
    valid[0] = True
    clips, slots = [], []
    size = len(arrays["xy"])
    for slot, bounds in enumerate(available_windows(arrays), start=1):
        if bounds is None or bounds == (0, size):
            continue
        start, stop = bounds
        clips.append({key: value[start:stop] for key, value in arrays.items()
                      if value.ndim and len(value) == size})
        slots.append(slot)
    if clips:
        for slot, score in zip(slots, forward_windows(clips), strict=True):
            if not np.any(valid[:slot] & np.all(scores[:slot] == score, axis=1)):
                scores[slot] = score
                valid[slot] = True
    return {
        "ids": [item["label_id"] for item in top3],
        "raw": [item["score"] for item in top3],
        "embedding": hidden.tolist(),
        "boundary_full": scores.tolist(),
        "window_valid": valid.tolist(),
    }
