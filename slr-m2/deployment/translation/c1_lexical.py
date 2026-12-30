"""Frozen C1 shortlist correction using only laptop NumPy/SciPy."""
import hashlib
import json
from pathlib import Path

import numpy as np
from scipy.special import erf, softmax

GAP = 400
STREAMS = ("joint", "joint_motion")
OFFSETS = np.array([0, 1, 3, 4])
HERE = Path(__file__).resolve().parent


class C1Lexical:
    def __init__(self):
        profile = json.loads((HERE / "c1_variant_b.json").read_text())
        path = HERE / "c1_variant_b.npz"
        if hashlib.sha256(path.read_bytes()).hexdigest() != profile["weights_sha256"]:
            raise ValueError("C1 lexical weights do not match the frozen profile")
        self.wire = profile["wire"]
        self.rule = profile["rule"]
        with np.load(path, allow_pickle=False) as weights:
            self.embedded = weights["embedded"]
            self.candidate = weights["candidate"]
            self.first = weights["first"]
            self.second = weights["second"]

    def correct(self, ids, segments):
        if len(ids) < 2 or not isinstance(segments, list) or len(segments) != len(ids):
            return ids
        try:
            shortlist = np.array([s["ids"] for s in segments])
            prior = np.array([s["scores"] for s in segments], dtype=float)
            # The wire transmits entropy followed by two margins, all rounded to
            # the original stream's float32 precision before laptop blending.
            streams = np.array([[s[self.wire][name] for name in STREAMS] for s in segments], dtype=np.float32)
        except (KeyError, TypeError, ValueError, OverflowError):
            return ids
        n = len(ids)
        if (shortlist.shape != (n, 3) or shortlist.dtype.kind not in "iu"
                or np.any((shortlist < 0) | (shortlist >= GAP)) or np.any(shortlist[:, 0] != ids)
                or np.any(np.diff(np.sort(shortlist, axis=1), axis=1) == 0)
                or prior.shape != (n, 3) or not np.isfinite(prior).all()
                or np.any((prior < 0) | (prior > 1)) or np.any(np.diff(prior, axis=1) > 0)
                or streams.shape != (n, 2, 3) or not np.isfinite(streams).all()
                or np.any((streams[..., 0] < 0) | (streams[..., 0] > 6))):
            return ids

        indices = np.arange(n)[:, None] + OFFSETS
        neighbors = np.pad(shortlist, ((2, 2), (0, 0)), constant_values=GAP)[indices]
        neighbor_probs = np.pad(prior, ((2, 2), (0, 0)))[indices]
        weights = np.sqrt(neighbor_probs)
        pooled = (weights[..., None] * self.embedded[neighbors]).sum(axis=2)
        pooled *= (weights.max(axis=2) / weights.sum(axis=2).clip(min=1e-8))[..., None]
        hidden = pooled.reshape(n, -1) @ self.first.T
        encoded = (.5 * hidden * (1 + erf(hidden / np.sqrt(2)))) @ self.second.T
        cloze = .15 * np.einsum("nd,nkd->nk", encoded, self.candidate[shortlist])
        lexical = (cloze - cloze[:, :1]).clip(-5, 5)
        reliability = softmax(-streams[..., 0], axis=1) - [2/3, 1/3]
        support = np.sum(reliability[..., None] * streams[..., 1:], axis=1).clip(-5, 5)
        logits = np.log(prior.clip(min=1e-12)) + self.rule["lexical"] * lexical
        logits[:, 1:] += self.rule["streams"] * support
        posterior = softmax(logits, axis=1)
        alternative = posterior[:, 1:].argmax(axis=1) + 1
        rows = np.arange(n)
        clears_threshold = posterior[rows, alternative] - posterior[:, 0] > self.rule["threshold"]
        # Slots 1 and 2 hold log P(candidate) - log P(fused winner).
        # Require support for this exact alternative from at least one stream.
        corroborated = (streams[rows, :, alternative] > 0).any(axis=1)
        use = clears_threshold & corroborated
        return shortlist[rows, np.where(use, alternative, 0)].tolist()
