"""Single-view SL-GCN fine-tuning, clip-level teacher fusion and export."""
from collections import defaultdict
import json
from pathlib import Path
import random
import re
import shutil
import tarfile
import time

import numpy as np
import torch
from torch.nn import functional as F
from torch.utils.data import DataLoader, Dataset

from data import (STREAMS, VIEWS, BoneWindowDataset, augment, features, fingerprint,
                  read, require, save, sha)
from architecture_data import STREAM_WEIGHTS
from architecture_models import build_model

FRONT_WEIGHTS = {"bone":"7934805bf89a912bc2d450c83facc19d73a72d5b22beb38189968ff6ff2bbddf","bone_motion":"2fc6c4b434ebcf034bed230c3e4342af1270cdd8a95b85b3c6138d298ad349ab","joint":"ae3bcf3785bd739f1ba138e138c98c49f2851858e1c888103f09c37243ff043f","joint_motion":"c4f232a12918217b87a0d701196e37613017a0efc878dadcc3e6213ba0655e12"}


def published(path, filename):
    key = "index_sha256" if filename == "index.json" else filename + "_sha256"
    require(read(path / "_SUCCESS").get(key) == sha(path / filename),
            f"Incomplete or changed artifact: {path}")


class Clips(Dataset):
    def __init__(self, config, split, stream, training=False):
        self.root = Path(config["CACHE_ROOT"])
        published(self.root, "index.json")
        index = read(self.root / "index.json")
        if index["contract"]["pilot"]:
            require(config["RUN_MODE"] == "PREFLIGHT", "Pilot cache is for PREFLIGHT only")
        self.labels = read(self.root / "labels.json")
        require(sha(self.root / "labels.json") == index["label_sha256"], "Cache labels changed")
        self.rows = [(shard, row) for shard in index["shards"] for row in shard["samples"]
                     if row["split"] == split]
        if training:
            excluded = set(config["FILTER_POLICY"])
            self.rows = [(shard, row) for shard, row in self.rows
                         if row["signer_id"] not in excluded and
                         (not config["FRONT_ONLY"] or row["view"] == "front")]
            require(len({row["label_id"] for _, row in self.rows}) == 400, "Training lost classes")
        self.config, self.stream, self.training = config, stream, training
        self.epoch = 0
        self.local = Path(config["LOCAL_ROOT"]) / "cache" / sha(self.root / "index.json")
        self.local.mkdir(parents=True, exist_ok=True)
        self.handles = {}
        require(bool(self.rows), f"No clips for split {split}")

    def __len__(self):
        return len(self.rows)

    def __getitem__(self, index):
        shard, row = self.rows[index]
        name = shard["file"]
        if name not in self.handles:
            local = self.local / name
            if not local.exists() or sha(local) != shard["sha256"]:
                shutil.copyfile(self.root / name, local)
            require(sha(local) == shard["sha256"], f"Bad cached shard: {name}")
            self.handles[name] = tarfile.open(local)
        with self.handles[name].extractfile(row["sample_id"] + ".npz") as member:
            import io
            with np.load(io.BytesIO(member.read()), allow_pickle=False) as archive:
                arrays = dict(archive)
        if self.training:
            rng = np.random.default_rng([self.config["SEED"], self.epoch, index])
            arrays = augment(arrays, self.config["AUGMENTATION_PRESET"],
                             self.config["AUGMENTATION_CONFIG"], rng)
        item = features(arrays, self.stream)
        result = BoneWindowDataset([item], self.training)[0]
        return result | row

    def close(self):
        for handle in self.handles.values():
            handle.close()


def loss(student, labels, teacher, mask, temperature, alpha):
    ce = F.cross_entropy(student, labels, reduction="none")
    if alpha == 0 or not mask.any():
        return ce.mean()
    kl = F.kl_div(F.log_softmax(student.float() / temperature, dim=-1),
                  F.softmax(teacher.detach().float() / temperature, dim=-1),
                  reduction="none").sum(-1)
    return torch.where(mask, (1 - alpha) * ce + alpha * temperature ** 2 * kl, ce).mean()


def forward(model, batch, device):
    return model(*(batch[key].to(device) for key in ("x", "real", "time")))


def load_model(path, labels, device):
    saved_labels = path.parent / "label_map.json"
    if not saved_labels.exists():
        saved_labels = path.parent.parent / "label_map.json"
    require(read(saved_labels) == labels, f"Checkpoint label map differs: {path}")
    model = build_model("sl_gcn", len(labels)).to(device)
    # Original 07c checkpoints contain a NumPy RNG tuple. Legacy loading is
    # restricted to the four checksums published by Minh for this release.
    trusted_legacy = sha(path) in FRONT_WEIGHTS.values()
    state = torch.load(path, map_location="cpu", weights_only=not trusted_legacy)
    model.load_state_dict(state["model"], strict=True)
    return model


def scores(model, clips, device):
    model.eval()
    result = []
    with torch.inference_mode():
        for batch in DataLoader(clips, batch_size=clips.config["BATCH_SIZE"]):
            result.append(forward(model, batch, device).float().cpu().numpy())
    return np.concatenate(result)


def statistics(logits, rows):
    from sklearn.metrics import confusion_matrix, f1_score

    actual = np.asarray([r["label_id"] for r in rows])
    top = logits.argmax(1)
    top5 = np.argsort(-logits, axis=1, kind="stable")[:, :5]

    def summarize(mask):
        support = np.unique(actual[mask])
        return {"n": int(mask.sum()), "top1": float((top[mask] == actual[mask]).mean()),
                "top5": float((top5[mask] == actual[mask, None]).any(-1).mean()),
                "macro_f1_400": float(f1_score(actual[mask], top[mask], labels=np.arange(logits.shape[1]),
                                                average="macro", zero_division=0)),
                "macro_f1_supported": float(f1_score(actual[mask], top[mask],
                                                      labels=support, average="macro", zero_division=0))}

    def slices(field):
        values = np.asarray([r[field] for r in rows])
        return {str(v): summarize(values == v) for v in np.unique(values)}

    by_view = slices("view")
    by_signer = slices("signer_id")
    matrix = confusion_matrix(actual, top, labels=np.arange(logits.shape[1]))
    return {"overall": summarize(np.ones(len(rows), dtype=bool)), "by_view": by_view,
            "macro_view_top1": float(np.mean([v["top1"] for v in by_view.values()])),
            "by_signer": by_signer, "worst_signer": min(by_signer, key=lambda s: by_signer[s]["top1"]),
            "confusion_matrix": matrix.tolist(), "per_class_support": matrix.sum(1).tolist(),
            "per_class_correct": matrix.diagonal().tolist(),
            "missing_hand_fraction_mean": float(np.mean([r.get("missing_hand_fraction", 0) for r in rows]))}


def export_predictions(root, logits, rows):
    root.mkdir(parents=True, exist_ok=True)
    np.save(root / "logits.npy", logits, allow_pickle=False)
    with (root / "predictions.jsonl").open("w", encoding="utf-8") as output:
        for row, predicted in zip(rows, logits.argmax(1), strict=True):
            output.write(json.dumps(row | {"prediction": int(predicted)}) + "\n")
    result = statistics(logits, rows)
    save(root / "metrics.json", result)
    return result


def predict(config, paths, split, device):
    result = []
    expected = None
    labels = None
    for stream, path in paths.items():
        clips = Clips(config, split, stream)
        labels = clips.labels
        try:
            rows = [row for _, row in clips.rows]
            keys = [row["sample_id"] for row in rows]
            require(expected is None or expected == keys, "Prediction order differs across streams")
            expected = keys
            result.append(scores(load_model(path, labels, device), clips, device))
        finally:
            clips.close()
    weights = [STREAM_WEIGHTS[STREAMS.index(s)] for s in paths]
    return np.average(result, axis=0, weights=weights).astype(np.float32), rows


def fuse_views(logits, rows):
    groups = defaultdict(list)
    for i, row in enumerate(rows):
        groups[row["recording_group_id"]].append(i)
    fused, metadata = [], []
    for group, indices in sorted(groups.items()):
        views = [rows[i]["view"] for i in indices]
        if set(views) != set(VIEWS):
            continue
        require(len(indices) == 3 and len({rows[i]["label_id"] for i in indices}) == 1,
                f"Invalid teacher group: {group}")
        fused.append(logits[indices].mean(0))
        metadata.append(rows[indices[0]] | {"sample_id": group, "view": "fused"})
    require(bool(fused), "No complete recording groups")
    return np.stack(fused), metadata


def run_checkpoint(root):
    published(root, "manifest.json")
    manifest = read(root / "manifest.json")
    path = root / "best.pt"
    require(sha(path) == manifest["best_sha256"], f"Invalid checkpoint: {path}")
    return path


def selected_paths(mapping, require_four=False):
    require(bool(mapping) and set(mapping) <= set(STREAMS), "Provide selected run directories")
    require(not require_four or set(mapping) == set(STREAMS), "Teacher needs all four A1 streams")
    return {stream: run_checkpoint(Path(path)) for stream, path in mapping.items()}


def prepare_teacher(config, device):
    paths = selected_paths(config["A_RUNS"], require_four=True)
    recipes = [read(path.parent / "config.json") for path in paths.values()]
    common = [fingerprint({k: v for k, v in recipe.items() if k not in ("stream", "init", "runner")})
              for recipe in recipes]
    require(len(set(common)) == 1 and all(r["mode"] == "A" and not r["front_only"] and
            not r["filter"] for r in recipes), "Teacher requires one matched pooled A1 recipe")
    root = Path(config["TEACHER_CACHE_PATH"])
    require(not root.exists(), "Choose a new, empty Teacher path")
    pending = root.with_name(root.name + ".building")
    pending.mkdir(parents=True, exist_ok=False)
    clean, rows = predict(config, paths, "train", device)
    fused, groups = fuse_views(clean, rows)
    np.save(pending / "teacher.npy", fused, allow_pickle=False)
    save(pending / "groups.json", [r["recording_group_id"] for r in groups])
    validation, val_rows = predict(config, paths, "val", device)
    val_fused, val_groups = fuse_views(validation, val_rows)
    export_predictions(pending / "validation-single", validation, val_rows)
    export_predictions(pending / "validation-teacher-groups", val_fused, val_groups)
    save(pending / "manifest.json", {"checkpoints": {s: sha(p) for s, p in paths.items()},
          "train_cache": sha(Path(config["CACHE_ROOT"]) / "index.json"),
          "weights": dict(zip(STREAMS, STREAM_WEIGHTS)), "train_groups": len(groups),
          "train_groups_total": len({r["recording_group_id"] for r in rows}),
          "files": {name: sha(pending / name) for name in ("teacher.npy", "groups.json")}})
    save(pending / "_SUCCESS", {"manifest.json_sha256": sha(pending / "manifest.json")})
    pending.replace(root)
