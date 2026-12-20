"""Find the most active interval using hand geometry."""

import numpy as np


def motion_bounds(frames, start, stop):
    """Find a roughly 75%-length window around reliable hand motion."""
    local = frames[start:stop].reshape(-1, 137, 3)[:, 95:, :2].reshape(-1, 2, 21, 2)
    present = np.any(local != 0, axis=(2, 3))
    # Wrist translation and local finger motion carry different evidence.
    wrist = local[:, :, :1]
    shape = local - wrist
    translation = np.linalg.norm(np.diff(wrist, axis=0), axis=-1).squeeze(-1)
    articulation = np.linalg.norm(np.diff(shape[:, :, 1:], axis=0), axis=-1).mean(axis=2)
    energy = np.where(present[1:] & present[:-1], translation + articulation, 0.).max(axis=1)
    if len(energy) < 5 or energy.sum() < 1e-6:
        return start, stop
    energy = np.minimum(energy, np.quantile(energy, .9) + 1e-6)
    width = max(5, round(.75 * len(local)))
    windows = np.convolve(energy, np.ones(width - 1), mode='valid')
    center = (len(windows) - 1) / 2
    # Prefer the middle when several equally active windows are available.
    order = np.lexsort((np.abs(np.arange(len(windows)) - center), -windows))
    begin = int(order[0])
    return start + begin, start + begin + width
