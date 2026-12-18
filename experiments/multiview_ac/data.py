"""Verified multiview cache and original 07c feature contract."""
import hashlib
import io
import json
import os
from pathlib import Path
import shutil
import sys
import tarfile

import numpy as np
import torch

sys.path.insert(0, str(Path(__file__).parent / "upstream"))
from architecture_data import SL_NODES, STREAMS, bone_features, joint_features, motion_features
from short_gap import repair
from slgcn_bone_07b import BoneWindowDataset

VIEWS = ("front", "left", "right")
COUNTS = {"train": 17325, "val": 3711, "test": 3712}
FIELDS = ("xy", "usable_mask", "observed_mask", "imputed_mask", "association_method",
          "frame_indices", "timestamps", "normalization_fallback")


def sha(path):
    with Path(path).open("rb") as handle:
        return hashlib.file_digest(handle, "sha256").hexdigest()


def fingerprint(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True).encode()).hexdigest()


def read(path):
    return json.loads(Path(path).read_text(encoding="utf-8"))


def save(path, value):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    temp = path.with_suffix(path.suffix + ".tmp")
    temp.write_text(json.dumps(value, ensure_ascii=False, indent=2), encoding="utf-8")
    os.replace(temp, path)


def require(condition, message):
    if not condition:
        raise ValueError(message)


def unpack(source, target, expected):
    require(sha(source) == expected, f"SHA256 mismatch: {source}")
    with tarfile.open(source) as archive:
        for item in archive:
            path = target / item.name
            require(path.resolve().is_relative_to(target.resolve()) and item.isfile(),
                    f"Unexpected TAR member: {item.name}")
            path.parent.mkdir(parents=True, exist_ok=True)
            with archive.extractfile(item) as src, path.open("wb") as output:
                shutil.copyfileobj(src, output)


def audit(rows, labels, split):
    from collections import Counter, defaultdict

    require(set(labels.values()) == set(range(400)), "Invalid 400-class mapping")
    groups = defaultdict(list)
    counts = Counter()
    signers = {s: k for k, members in split["signers"].items() for s in members}
    require(len(signers) == sum(map(len, split["signers"].values())), "Overlapping signers")
    ids = set()
    video_hashes = {}
    for row in rows:
        sample, group = row["sample_id"], row["recording_group_id"]
        key = (row["split"], row["signer_id"], row["label_id"])
        require(row["analysis_eligible"] and row["view"] in VIEWS and sample not in ids,
                f"Ineligible/duplicate/invalid sample: {sample}")
        require(signers.get(key[1]) == key[0] and labels[row["gloss"]] == key[2], sample)
        ids.add(sample)
        groups[group].append((key, row["view"]))
        previous = video_hashes.setdefault(row["source_video_sha256"], key[0])
        require(previous == key[0], f"Duplicate source crosses splits: {sample}")
        counts[key[0], row["view"]] += 1
    for group, samples in groups.items():
        require(len({key for key, _ in samples}) == 1 and
                len({view for _, view in samples}) == len(samples), f"Group collision: {group}")
    require(all(counts[s, "front"] == n for s, n in COUNTS.items()), f"Front counts: {counts}")
    return {f"{s}/{v}": n for (s, v), n in counts.items()}


# Rotation and scale apply to all observed/imputed points in normalized XY.
# Shift is omitted because root/hand centering can cancel it. Mirror is disabled.
PRESETS = {
    "BASELINE": {},
    "LIGHT": {"rotate": (0.35, 4), "scale": (0.35, .05), "jitter": (.20, .003),
              "speed": (.20, .08)},
    "STRONG": {"rotate": (.50, 8), "scale": (.45, .10), "jitter": (.35, .006),
               "speed": (.35, .15), "frame_drop": (.25, .06), "landmark_drop": (.25, .08)},
}


def augment(arrays, preset, overrides, rng):
    settings = PRESETS[preset] | overrides
    require(set(settings) <= set(PRESETS["STRONG"]), "Unsupported transform")
    if not settings:
        return arrays
    a = {key: value.copy() for key, value in arrays.items()}
    available = []
    for name, (probability, magnitude) in settings.items():
        require(0 <= probability <= 1 and magnitude >= 0, f"Invalid augmentation: {name}")
        if rng.random() < probability:
            available.append((name, magnitude))
    rng.shuffle(available)
    for name, magnitude in available[:2]:
        xy = a["xy"]
        if name == "rotate":
            angle = np.deg2rad(rng.uniform(-magnitude, magnitude))
            cosine, sine = np.cos(angle), np.sin(angle)
            xy[:] = xy @ np.array([[cosine, sine], [-sine, cosine]], dtype=xy.dtype)
        elif name == "scale":
            xy *= rng.uniform(1 - magnitude, 1 + magnitude)
        elif name == "jitter":
            xy += rng.normal(0, magnitude, size=(1, xy.shape[1], 2)).astype(xy.dtype)
        elif name in ("speed", "frame_drop") and len(xy) >= 8:
            length = len(xy)
            if name == "speed":
                new_length = max(2, round(length / rng.uniform(1 - magnitude, 1 + magnitude)))
                indices = np.rint(np.linspace(0, length - 1, new_length)).astype(int)
            else:
                indices = np.r_[0, np.flatnonzero(rng.random(length - 2) >= magnitude) + 1, length - 1]
            a = {key: value[indices] for key, value in a.items()}
            if name == "speed":
                a["frame_indices"] = np.arange(len(indices))
        elif name == "landmark_drop" and len(xy) >= 8:
            start = rng.integers(0, len(xy) - 1)
            stop = min(len(xy), start + max(1, round(len(xy) * magnitude)))
            node = rng.choice(np.arange(8, 50), size=3, replace=False)
            xy[start:stop, node] = np.nan
            for mask in ("usable_mask", "observed_mask", "imputed_mask"):
                a[mask][start:stop, node] = False
    require(np.array_equal(np.isfinite(a["xy"]).all(-1), a["usable_mask"]), "Augmented mask")
    return a


def features(arrays, stream):
    values = joint_features(arrays)[:, SL_NODES][:150]
    if stream.startswith("bone"):
        values = bone_features(values)
    mapping = arrays["frame_indices"][:len(values)]
    if stream.endswith("_motion"):
        values = motion_features(values, np.arange(len(values)), mapping)
    indices = np.arange(150) % len(values)
    return {"x": torch.from_numpy(values[indices]), "real": torch.ones(150, dtype=torch.bool),
            "time": torch.zeros(150, 2), "frame_indices": torch.from_numpy(mapping[indices])}
