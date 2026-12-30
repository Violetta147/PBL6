"""Interpolate C1's 25 Hz grid inside short, fully observed intervals."""
import numpy as np


def interpolate_observed(arrays, sampled, max_gap=0.12):
    timestamps = np.asarray(arrays["timestamps"])
    if len(timestamps) < 2:
        return sampled
    grid = sampled["timestamps"]
    right = np.searchsorted(timestamps, grid, side="right").clip(1, len(timestamps) - 1)
    left = right - 1
    duration = timestamps[right] - timestamps[left]
    offset = (grid - timestamps[left]) / duration
    between = (offset > 0) & (offset < 1) & (duration <= max_gap)
    observed = np.asarray(arrays["observed_mask"], dtype=bool)
    mask = (observed[left] & observed[right]) & between[:, None]
    xy = np.asarray(arrays["xy"])
    interpolated = xy[left] + offset[:, None, None] * (xy[right] - xy[left])
    return {**sampled, "xy": np.where(mask[..., None], interpolated, sampled["xy"]).astype(xy.dtype)}
