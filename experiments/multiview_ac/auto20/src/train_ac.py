"""Explicit notebook modes, checkpoints and final evaluation."""
import os
from pathlib import Path
import re
import time

import numpy as np
import torch
from torch.nn import functional as F
from torch.utils.data import DataLoader

from cache_ac import build
from data import STREAMS, features, read, require, save, sha
from run_ac import (FRONT_WEIGHTS, Clips, export_predictions, forward, load_model, loss, predict,
                    prepare_teacher, published, scores, selected_paths)
from runner import seed_all
from architecture_models import build_model


POLICY = {"monitor": "val_top1", "threshold_abs": 0.0005, "factor": 0.5,
          "min_lr": 1e-5, "lr_wait": 2, "stop_wait": 5, "version": "auto20-v1"}


def validate(model, clips, device):
    logits = scores(model, clips, device)
    rows = [row for _, row in clips.rows]
    y = np.asarray([row["label_id"] for row in rows], dtype=np.int64)
    views = np.asarray([row["view"] for row in rows])
    correct = logits.argmax(1) == y
    val_loss = float(F.cross_entropy(torch.from_numpy(logits), torch.from_numpy(y)))
    require(np.isfinite(val_loss), "Non-finite Val loss")
    return {"val_top1": float(correct.mean()), "val_loss": val_loss,
            "by_view": {str(v): float(correct[views == v].mean()) for v in np.unique(views)}}


def rank(metrics):
    return metrics["val_top1"], -metrics["val_loss"]


def checkpoint(path, state):
    temp = path.with_suffix(".tmp")
    torch.save(state, temp)
    os.replace(temp, path)


def teacher_targets(config):
    root = Path(config["TEACHER_CACHE_PATH"])
    published(root, "manifest.json")
    manifest = read(root / "manifest.json")
    for name, digest in manifest["files"].items():
        require(sha(root / name) == digest, f"Bad teacher file: {name}")
    require(manifest["train_cache"] == sha(Path(config["CACHE_ROOT"]) / "index.json"),
            "Teacher belongs to a different cache")
    vectors = np.load(root / "teacher.npy", allow_pickle=False)
    keys = read(root / "groups.json")
    require(vectors.shape == (len(keys), 400) and len(set(keys)) == len(keys)
            and np.isfinite(vectors).all(), "Invalid teacher targets")
    return dict(zip(keys, vectors, strict=True)), manifest


def train(config, stream, device):
    mode = config["STUDENT_MODE"] if config["RUN_MODE"] == "TRAIN_C" else "A"
    require(mode in ("A", "C0", "C1"), "Choose C0 or C1")
    source = (selected_paths(config["A_RUNS"])[stream] if mode != "A" else
              Path(config["INIT_ROOT"]) / stream / "best.pt")
    cache_sha = sha(Path(config["CACHE_ROOT"]) / "index.json")
    if mode == "A":
        receipt = source.with_suffix(".pt.sha256")
        require(sha(source) == receipt.read_text().strip() == FRONT_WEIGHTS[stream], f"Init checksum mismatch: {source}")
        init_config = read(source.parent / "config.json")
        require(init_config["stream"] == stream and init_config["feature_shape"] == [150, 28, 8],
                f"Wrong 07c checkpoint: {source}")
        for name in ("architecture_models.py", "architecture_data.py", "short_gap.py",
                     "slgcn_bone_07b.py"):
            require(init_config["code_hashes"][name] == sha(Path(__file__).parent / "upstream" / name),
                    f"Upstream adapter/model drift: {name}")
    else:
        require(read(source.parent / "config.json")["cache"] == cache_sha, "A1 cache differs")
    targets, teacher = teacher_targets(config) if mode == "C1" else ({}, None)
    if teacher:
        require(teacher["checkpoints"][stream] == sha(source), "Teacher/A1 initialization mismatch")
    recipe = {"mode": mode, "stream": stream, "seed": config["SEED"], "cache": cache_sha,
              "init": sha(source), "runner": config["RUNNER_ID"], "preset": config["AUGMENTATION_PRESET"],
              "augmentation": config["AUGMENTATION_CONFIG"], "front_only": config["FRONT_ONLY"],
              "filter": config["FILTER_POLICY"], "steps": config["MAX_STEPS"], "epochs": config["EPOCHS"],
              "batch": config["BATCH_SIZE"], "lr": config["LR"], "teacher": teacher,
              "temperature": config["T"], "alpha": config["ALPHA"], "device": str(device),
              "policy": POLICY,
              "code": {p.name: sha(p) for p in sorted(Path(__file__).parent.glob("*.py"))}}
    require(re.fullmatch(r"[A-Za-z0-9_-]+", config["RUN_ID"]) and
            re.fullmatch(r"[A-Za-z0-9_-]+", config["RUNNER_ID"]), "Unsafe run identifiers")
    root = Path(config["OUTPUT_ROOT"]) / mode / stream / (config["RUNNER_ID"] + "-" + config["RUN_ID"])
    root.mkdir(parents=True, exist_ok=True)
    cfg = root / "config.json"
    last = root / "last.pt"
    if cfg.exists():
        require(read(cfg) == recipe, f"Run config differs: {root}")
        if (root / "_SUCCESS").exists():
            published(root, "manifest.json")
            require(sha(root / "best.pt") == read(root / "manifest.json")["best_sha256"],
                    "Completed checkpoint changed")
            print("Already complete", root)
            return
        require(config["RESUME"] or not last.exists(), f"Set RESUME=True for {root}")
    else:
        require(not last.exists() and not (root / "_SUCCESS").exists(), "Missing run config")
        save(cfg, recipe)
    train_set = Clips(config, "train", stream, training=True)
    val_set = Clips(config, "val", stream)
    labels = train_set.labels
    save(root / "label_map.json", labels)
    seed_all(config["SEED"])
    model = load_model(source, labels, device)
    optimizer = torch.optim.SGD(model.parameters(), lr=config["LR"], momentum=.9,
                                nesterov=True, weight_decay=1e-4)
    # PyTorch reduces after patience + 1 consecutive bad epochs.
    scheduler = torch.optim.lr_scheduler.ReduceLROnPlateau(
        optimizer, mode="max", factor=POLICY["factor"], patience=POLICY["lr_wait"] - 1,
        threshold_mode="abs", threshold=POLICY["threshold_abs"], min_lr=POLICY["min_lr"])
    epoch, step, best_epoch, stale, history = 0, 0, 0, 0, []
    expected_steps = (len(train_set) + recipe["batch"] - 1) // recipe["batch"]
    require(recipe["steps"] == expected_steps * recipe["epochs"],
            "Budget does not match complete epochs for this dataset")
    if teacher:
        require(set(targets) == {r["recording_group_id"] for _, r in train_set.rows},
                "Incomplete or mismatched Teacher groups")
    if last.exists():
        state = torch.load(last, weights_only=True, map_location="cpu")
        require(state["recipe_sha"] == sha(cfg), "Resume config hash mismatch")
        model.load_state_dict(state["model"])
        optimizer.load_state_dict(state["optimizer"])
        scheduler.load_state_dict(state["scheduler"])
        stale, best_epoch, initial = state["stale"], state["best_epoch"], state["initial"]
        epoch, step, best, history = state["epoch"], state["step"], tuple(state["best"]), state["history"]
        print("Resumed", stream, "epoch", epoch, "lr", optimizer.param_groups[0]["lr"], "stale", stale)
        del state
    else:
        initial = validate(model, val_set, device)
        best = rank(initial)
        scheduler.step(best[0])
        checkpoint(root / "best.pt", {"model": model.state_dict(), "epoch": 0})
        save(root / "initial.json", initial)
        print("Epoch 0", stream, initial, flush=True)
    print("Run output:", root, "train clips:", len(train_set), "val clips:", len(val_set), flush=True)
    try:
        while epoch < recipe["epochs"] and stale < POLICY["stop_wait"]:
            lr = optimizer.param_groups[0]["lr"]
            started = time.monotonic()
            seed_all(recipe["seed"] + epoch)
            train_set.epoch = epoch
            generator = torch.Generator().manual_seed(recipe["seed"] + epoch)
            batches = DataLoader(train_set, batch_size=recipe["batch"], shuffle=True, generator=generator)
            model.train()
            mean_loss, hits, count, kd_rows, start_step = 0., 0, 0, 0, step
            for batch in batches:
                y = batch["label_id"].to(device)
                optimizer.zero_grad(set_to_none=True)
                prediction = forward(model, batch, device)
                if targets:
                    values = [targets.get(group) for group in batch["recording_group_id"]]
                    mask = torch.tensor([value is not None for value in values], device=device)
                    tensor = torch.from_numpy(np.stack([
                        value if value is not None else np.zeros(400, np.float32) for value in values
                    ])).to(device)
                    error = loss(prediction, y, tensor, mask, recipe["temperature"], recipe["alpha"])
                    kd_rows += int(mask.sum())
                else:
                    error = F.cross_entropy(prediction, y)
                require(bool(torch.isfinite(error)), "Non-finite training loss")
                error.backward()
                optimizer.step()
                step += 1
                mean_loss += float(error.detach()) * len(y)
                hits += int((prediction.argmax(-1) == y).sum())
                count += len(y)
                if (step - start_step) % 500 == 0:
                    print(stream, "epoch", epoch+1, "batch", step-start_step, "/", expected_steps, flush=True)
            require(count == len(train_set) and step-start_step == expected_steps, "Incomplete epoch")
            metrics = validate(model, val_set, device)
            key = rank(metrics)
            previous = scheduler.best
            scheduler.step(key[0])
            # Separate counter survives each LR reduction. Save even small genuine gains.
            stale = 0 if scheduler.best > previous else stale + 1
            log = {"epoch": epoch + 1, "steps": step, "train_loss": mean_loss / count,
                   "train_top1": hits / count, "kd_rows": kd_rows, "train_rows_seen": count,
                   **metrics, "seconds": time.monotonic() - started,
                   "lr": lr, "next_lr": optimizer.param_groups[0]["lr"], "stale": stale,
                   "epoch_steps": step - start_step}
            history.append(log)
            epoch += 1
            if key > best:
                checkpoint(root / "best.pt", {"model": model.state_dict(), "epoch": epoch})
                best, best_epoch = key, epoch
            log["best_epoch"] = best_epoch
            checkpoint(last, {"epoch": epoch, "step": step, "best": best, "history": history,
                              "scheduler": scheduler.state_dict(), "stale": stale,
                              "initial": initial, "best_epoch": best_epoch,
                              "recipe_sha": sha(cfg), "model": model.state_dict(),
                              "optimizer": optimizer.state_dict()})
            save(root / "history.json", history)
            print(stream, log, flush=True)
        save(root / "history.json", history)
        reason = "early_stopping" if stale >= POLICY["stop_wait"] else "max_epochs"
        print(stream, reason, "epoch", epoch, "best epoch", best_epoch, "Top-1", best[0], flush=True)
        require(torch.load(root / "best.pt", weights_only=True, map_location="cpu")["epoch"] == best_epoch,
                "Best checkpoint disagrees with training history")
        model = load_model(root / "best.pt", labels, device)
        export_predictions(root, scores(model, val_set, device), [row for _, row in val_set.rows])
        save(root / "manifest.json", {"best_sha256": sha(root / "best.pt"), "last_sha256": sha(last),
              "config_sha256": sha(cfg), "steps": step, "epochs": epoch, "device": str(device),
              "initial": initial, "best_epoch": best_epoch, "best_top1": best[0],
              "best_loss": -best[1], "stop_reason": reason, "kept_input": best_epoch == 0,
              "gpu": torch.cuda.get_device_name(device) if device.type == "cuda" else None})
        save(root / "_SUCCESS", {"manifest.json_sha256": sha(root / "manifest.json")})
    finally:
        train_set.close()
        val_set.close()


def export_bone(config, path, output):
    import onnxruntime

    clips = Clips(config, "val", "bone")
    try:
        model = load_model(path, clips.labels, "cpu").eval()
        class FixedBone(torch.nn.Module):
            def forward(self, x):
                return model(x, torch.ones((1, 150), dtype=torch.bool, device=x.device),
                             torch.zeros((1, 150, 2), device=x.device))
        wrapper = FixedBone()
        wrapper.add_module("classifier", model)
        x = clips[0]["x"].unsqueeze(0)
        artifact = output / "slgcn_07b.onnx"
        torch.onnx.export(wrapper, (x,), str(artifact), input_names=["x"], output_names=["logits"],
                          opset_version=17, dynamo=False)
        session = onnxruntime.InferenceSession(str(artifact), providers=["CPUExecutionProvider"])
        errors = []
        for index in np.linspace(0, len(clips) - 1, 9, dtype=int):
            x = clips[int(index)]["x"].unsqueeze(0)
            with torch.inference_mode():
                expected = wrapper(x).numpy()
            actual = session.run(["logits"], {"x": x.numpy()})[0]
            require(np.allclose(expected, actual, atol=2e-4, rtol=2e-4) and
                    expected.argmax() == actual.argmax(), "ONNX parity failed")
            errors.append(float(np.max(np.abs(expected - actual))))
        save(output / "label_map.json", clips.labels)
        save(output / "onnx_parity.json", {"clips": len(errors), "max_error": max(errors),
              "opset": 17, "shape": [1,150,28,8], "onnx_sha256": sha(artifact),
              "checkpoint_sha256": sha(path), "top1_agreement": 1.0, "device_check": "pending"})
    finally:
        clips.close()


def dispatch(config):
    mode = config["RUN_MODE"]
    if mode in ("AUDIT_CACHE", "PILOT_CACHE"):
        build(config, pilot_only=mode == "PILOT_CACHE")
        return
    if mode == "SMOKE":
        from smoke_ac import smoke
        smoke()
        return
    device = torch.device(config["DEVICE"])
    require(device.type != "cuda" or torch.cuda.is_available(), "Select a Colab GPU runtime")
    if mode == "PREFLIGHT":
        for stream in config["STREAMS_TO_TRAIN"]:
            clips = Clips(config, "val", stream)
            try:
                model = build_model("sl_gcn", len(clips.labels)).to(device)
                root = config.get("INIT_ROOT")
                if root:
                    path = Path(root) / stream / "best.pt"
                    require(sha(path) == FRONT_WEIGHTS[stream], "Incorrect original 07c checkpoint")
                    model = load_model(path, clips.labels, device)
                indices = {}
                for i, (_, row) in enumerate(clips.rows):
                    indices.setdefault(row["view"], i)
                items = [clips[i] for i in indices.values()]
                batch = {k: torch.stack([item[k] for item in items]) for k in ("x", "real", "time")}
                started = time.monotonic()
                output = forward(model, batch, device)
                y = torch.tensor([item["label_id"] for item in items], device=device)
                F.cross_entropy(output, y).backward()
                require(bool(torch.isfinite(output).all()), f"Non-finite {stream} output")
                print(stream, [item["sample_id"] for item in items], tuple(output.shape),
                      "forward/backward seconds", time.monotonic() - started, flush=True)
            finally:
                clips.close()
        return
    if mode in ("TRAIN_A", "TRAIN_C"):
        require(config["MAX_STEPS"] > 0 and config["EPOCHS"] > 0 and config["BATCH_SIZE"] > 0 and
                config["T"] > 0 and 0 <= config["ALPHA"] <= 1, "Invalid budget or KD config")
        require(bool(config["STREAMS_TO_TRAIN"]) and set(config["STREAMS_TO_TRAIN"]) <= set(STREAMS),
                "Invalid stream list")
        for stream in dict.fromkeys(config["STREAMS_TO_TRAIN"]):
            train(config, stream, device)
            if device.type == "cuda":
                torch.cuda.empty_cache()
        return
    if mode == "PREPARE_TEACHER":
        prepare_teacher(config, device)
        return
    require(mode in ("EVAL_A", "EVAL_C", "FINAL_EVAL_EXPORT"), "Invalid mode")
    require(re.fullmatch(r"[A-Za-z0-9_-]+", config["RUN_ID"]), "Invalid evaluation run ID")
    output = Path(config["OUTPUT_ROOT"]) / "reports" / config["RUN_ID"]
    output.mkdir(parents=True, exist_ok=False)
    do_test = mode == "FINAL_EVAL_EXPORT" and config["CONFIRM_TEST"]
    candidates = config["CANDIDATES"]
    require(bool(candidates), "Provide CANDIDATES")
    paths_by_candidate = {}
    for name, candidate in candidates.items():
        require(re.fullmatch(r"[A-Za-z0-9_-]+", name), "Invalid candidate name")
        if candidate == "FRONT":
            paths_by_candidate[name] = {s: Path(config["INIT_ROOT"]) / s / "best.pt" for s in STREAMS}
            for stream, path in paths_by_candidate[name].items():
                require(sha(path) == path.with_suffix(".pt.sha256").read_text().strip() == FRONT_WEIGHTS[stream],
                        f"Invalid Front checkpoint: {path}")
        else:
            paths_by_candidate[name] = selected_paths(candidate)
    save(output / "selection.json", {"split": "test" if do_test else "val",
         "checkpoints": {name: {s: sha(p) for s, p in paths.items()}
                         for name, paths in paths_by_candidate.items()}})
    summary = {}
    for name, paths in paths_by_candidate.items():
        logits, rows = predict(config, paths, "test" if do_test else "val", device)
        result = export_predictions(output / name, logits, rows)
        summary[name] = {k: v for k, v in result.items() if k != "confusion_matrix"}
        print(name, result["overall"], flush=True)
    save(output / "comparison.json", summary)
    if mode == "FINAL_EVAL_EXPORT" and config["EXPORT_CANDIDATE"]:
        path = paths_by_candidate[config["EXPORT_CANDIDATE"]]["bone"]
        export_bone(config, path, output)
    save(output / "_SUCCESS", {"selection_sha256": sha(output / "selection.json")})
