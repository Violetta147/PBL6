"""Adapt M2's closing turn and frozen 07b evidence to the precision policy."""
from __future__ import annotations

from hashlib import file_digest
from pathlib import Path
import sys

import numpy as np

CHECKPOINT = "7934805bf89a912bc2d450c83facc19d73a72d5b22beb38189968ff6ff2bbddf"
GALLERY_SHA256 = "5e9b739af7fb6c9388d9f5aaeb7018ee5d0dff06790967254fc94bdb09cd4f2e"
OUTPUTS = Path(__file__).with_name("precision_runtime") / "outputs"
WITNESS_FIELDS = {
    "ids": ((3,), np.int64),
    "raw": ((3,), np.float32),
    "embedding": ((256,), np.float32),
    "boundary_full": ((6, 400), np.float32),
    "window_valid": ((6,), np.bool_),
}


class TurnPrecision:
    def __init__(self) -> None:
        sys.path.insert(0, str(OUTPUTS / "sequence_corrector"))
        from run_precision import PrecisionCorrector
        from gallery_geometry import nearest_by_class, unit

        self._policy = PrecisionCorrector()
        if self._policy.profile["checkpoint"].item() != CHECKPOINT:
            raise ValueError("The precision policy requires the frozen 07b checkpoint")
        path = OUTPUTS / "hard_negative_verifier/07b_gallery.npz"
        with path.open("rb") as handle:
            if file_digest(handle, "sha256").hexdigest() != GALLERY_SHA256:
                raise ValueError("The isolated reference gallery differs from the frozen gallery")
        with np.load(path, allow_pickle=False) as gallery:
            if gallery["model_sha256"].item() != CHECKPOINT:
                raise ValueError("The isolated reference gallery uses another checkpoint")
            train = gallery["split"] == "train"
            self._reference = unit(gallery["embedding"][train])
            self._classes = gallery["gold"][train]
        self._nearest_by_class = nearest_by_class

    def correct(self, turn_id: str, items: list[dict], sources: dict[str, dict]) -> dict:
        witnesses = []
        usable = []
        for position, item in enumerate(items):
            source = sources.get(item["segment_id"], {})
            if source.get("checkpoint") != CHECKPOINT:
                raise ValueError("Turn includes a recognition result without frozen 07b provenance")
            usable.append(source.get("usable_fraction", 0.8))
            if source.get("windows") is not None:
                witnesses.append((f"{turn_id}:{position}", source["windows"]))

        bank = {"keys": np.array([key for key, _ in witnesses]), "model_sha256": np.array(CHECKPOINT)}
        for field, (shape, dtype) in WITNESS_FIELDS.items():
            bank[field] = np.asarray([w[field] for _, w in witnesses], dtype=dtype).reshape((-1, *shape))
        ids = bank["ids"]
        full = bank["boundary_full"]
        bank["windows"] = np.take_along_axis(full, ids[:, None], axis=2)
        similarity = self._nearest_by_class(bank["embedding"], self._reference, self._classes, np.unique(ids))
        bank["isolated_similarity"] = np.take_along_axis(similarity, ids, axis=1)
        result = self._policy.correct_turn({
            "turn_id": turn_id,
            "candidates": [item["raw"]["top5"] for item in items],
            "usable_fraction": usable,
        }, bank)
        return result | {"witnessed_segments": len(witnesses)}
