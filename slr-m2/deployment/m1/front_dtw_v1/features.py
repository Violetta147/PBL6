"""Generated from training/segmenter/auto20.py by export_live.py."""
import numpy as np


def wrist_tracks(a):
    # Prefer pose wrists. Hand detections can disappear during preparation.
    pose = a["usable_mask"][:, 4:6]
    hands = a["usable_mask"][:, [8, 29]]
    xy = np.where(pose[..., None], a["xy"][:, 4:6], a["xy"][:, [8, 29]])
    return xy, pose | hands


def velocity(x, valid):
    diff = np.diff(x, axis=0, prepend=x[:1])
    return np.where((valid & np.roll(valid, 1, axis=0))[..., None], diff, 0.)


def stream_features(a):
    """Causal, clip-independent features. Retain one prior frame across live chunks."""
    xy, mask = a["xy"], a["usable_mask"]
    wrist, ok = wrist_tracks(a)
    arms = np.concatenate([xy[:, 2:4], wrist], axis=1)
    valid = np.column_stack([mask[:, 2:4], ok])
    idx = np.array([0, 4, 8, 12, 16, 20])[None, :] + np.array([[8], [29]])
    hand = xy[:, idx]
    local_ok = mask[:, idx[:, 1:]] & mask[:, idx[:, :1]]
    local = hand[:, :, 1:] - hand[:, :, :1]
    articulation = np.linalg.norm(velocity(local, local_ok), axis=-1).mean(-1)
    parts = [arms, 5 * velocity(arms, valid), valid, 3 * local, local_ok,
             10 * articulation, a["observed_mask"][:, idx].mean(-1),
             a["imputed_mask"][:, idx].mean(-1)]
    return np.nan_to_num(np.column_stack([p.reshape(len(xy), -1) for p in parts]),
                         nan=0.).clip(-5, 5).astype(np.float32)
