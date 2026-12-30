"""Read-only quality and abstention checks for one closed C1 recognition window."""
from dataclasses import dataclass

import numpy as np

from deployment.m1.segmenter import Config, arm_states
from deployment.m2.classifier import LOW_CONFIDENCE_THRESHOLD


@dataclass(frozen=True)
class RejectionPolicy:
    # Initial operating point for the INT8 pair. These are not calibrated probabilities.
    min_hand_coverage: float = .35
    min_observations: int = 3
    min_confidence: float = LOW_CONFIDENCE_THRESHOLD
    min_margin: float = .15
    conflict_confidence: float = .60
    caution_confidence: float = .80


def inspect_landmarks(arrays, config: Config, policy: RejectionPolicy):
    """Assess exactly the frames visible to C1, before repair or cyclic repetition."""
    xy = np.asarray(arrays["xy"])[:150]
    ts = np.asarray(arrays["timestamps"], dtype=float)[:150]
    n = len(xy)
    if n < policy.min_observations:
        return "insufficient_frames", {"frames": n}
    if not np.isfinite(ts).all() or np.any(np.diff(ts) <= 0):
        return "invalid_timestamps", {"frames": n}
    # Neither reconstructed hands nor the resting hand can vouch for a missing signer hand.
    seen = (arrays["observed_mask"][:n] & arrays["usable_mask"][:n]
            & ~arrays["imputed_mask"][:n] & np.isfinite(xy).all(axis=-1))
    hands = seen[:, 8:].reshape(n, 2, 21)
    visible = hands[:, :, 0] & (hands.sum(axis=2) >= 11)
    visible &= arrays["association_method"][:n] != "ambiguous"
    states = np.asarray([arm_states(pose, mask, config) for pose, mask in zip(xy, seen)], dtype=object)
    active = states == "active"
    moving = active.any(axis=1)
    observed = (active & visible).any(axis=1)
    count = int(moving.sum())
    good = int(observed.sum())
    quality = dict(frames=n, active_frames=count, observed_frames=good,
                   hand_coverage=good / max(1, count))
    if not count:
        return ("no_activity" if (states == "rest").all(axis=1).any() else "tracking_loss"), quality
    if count < policy.min_observations:
        return "insufficient_activity", quality
    if good < policy.min_observations:
        return "hand_tracking_loss", quality

    # Include leading/trailing loss within the active span, excluding rest context.
    first, last = np.flatnonzero(moving)[[0, -1]]
    times = np.r_[ts[first], ts[observed], ts[last]]
    quality["longest_gap_seconds"] = float(np.diff(times).max())
    quality["patchy_tracking"] = (quality["longest_gap_seconds"] > config.gap + 1e-9
                                  or quality["hand_coverage"] < policy.min_hand_coverage)
    return None, quality


def inspect_prediction(top5, streams, policy: RejectionPolicy, *, patchy_tracking: bool):
    """Reject narrow wins and confident contradictions, allowing weak stream dissent."""
    confidence = top5[0]["score"]
    margin = confidence - top5[1]["score"]
    votes = {}
    for name, logits in streams.items():
        winner = int(logits.argmax())
        votes[name] = {"label_id": winner,
                       "confidence": float(1. / np.exp(logits - logits[winner]).sum())}
    conflict = len({v["label_id"] for v in votes.values()
                    if v["confidence"] >= policy.conflict_confidence}) > 1
    quality = dict(
        top1_label=top5[0].get("label"),
        top1_id=top5[0].get("label_id"),
        confidence=confidence,
        margin=margin,
        streams=votes,
        stream_conflict=conflict,
    )
    if confidence < policy.min_confidence:
        return "low_confidence", quality
    if margin < policy.min_margin:
        return "narrow_margin", quality
    if confidence < policy.caution_confidence:
        if patchy_tracking:
            return "hand_tracking_loss", quality
        if conflict:
            return "stream_conflict", quality
    return None, quality
