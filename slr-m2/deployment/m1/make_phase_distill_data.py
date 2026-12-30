"""Distil the existing phase teacher on fixed, read-only source clips."""
import argparse
import hashlib
from pathlib import Path
import time

import cv2
import numpy as np

from deployment.m1.front_dtw_v1.features import stream_features
from deployment.m1.live_tcn import FPS, KEYS, LOOKAHEAD, session, tracked
from deployment.m2.classifier import VisionExtractor


def read_features(path: Path, deadline: float) -> tuple[np.ndarray, np.ndarray]:
    capture = cv2.VideoCapture(str(path))
    extractor = VisionExtractor(crop_rescue_enabled=False)
    packed = {key: [] for key in KEYS}
    slots = []
    try:
        rate = capture.get(cv2.CAP_PROP_FPS)
        if not np.isfinite(rate) or rate <= 0:
            raise ValueError(f"Invalid source FPS in {path.name}")
        source_frame, previous_slot = 0, -1
        while time.monotonic() < deadline:
            ok, frame = capture.read()
            if not ok:
                break
            slot = int(source_frame * FPS / rate + 1e-9)
            source_frame += 1
            if slot == previous_slot:
                continue
            if slot >= FPS * 12:
                break
            previous_slot = slot
            slots.append(slot)
            height, width = frame.shape[:2]
            if width > 640:
                frame = cv2.resize(frame, (640, round(height * 640 / width)), interpolation=cv2.INTER_AREA)
            ok, jpeg = cv2.imencode(".jpg", frame, [cv2.IMWRITE_JPEG_QUALITY, 65])
            if not ok:
                raise ValueError(f"JPEG encoding failed for {path.name}")
            frame = cv2.imdecode(jpeg, cv2.IMREAD_COLOR)
            _, _, _, _, detections, _ = extractor.process_stream_frame(frame, True)
            row = extractor.phase_landmarks(detections, frame.shape[0] / frame.shape[1])
            for key in KEYS:
                packed[key].append(row[key][0])
        if time.monotonic() >= deadline:
            raise TimeoutError("Extraction deadline reached before the clip completed")
    finally:
        capture.release()
        extractor.close()
    if len(packed["xy"]) < 25:
        raise ValueError(f"Too few frames in {path.name}")
    positions = np.asarray(slots)
    grid = np.arange(positions[-1] + 1)
    right = np.searchsorted(positions, grid).clip(0, len(positions)-1)
    left = np.maximum(right-1, 0)
    nearest = np.where(grid-positions[left] <= positions[right]-grid, left, right)
    arrays = {key: np.stack(values)[nearest] for key, values in packed.items()}
    valid = np.array([tracked({"usable_mask": mask}) for mask in arrays["usable_mask"]])
    valid[-LOOKAHEAD:] = False
    return stream_features(arrays), valid


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--video-dir", required=True, type=Path)
    parser.add_argument("--out", required=True, type=Path)
    parser.add_argument("--exclude", type=Path, help="Plain-text source-file stems to keep out")
    parser.add_argument("--max-clips", type=int, default=32)
    parser.add_argument("--seconds", type=int, default=480)
    args = parser.parse_args()
    if not 1 <= args.seconds <= 1500 or args.max_clips < 2:
        parser.error("Use 1–1500 seconds and at least two clips")
    if args.out.exists():
        parser.error("Output directory already exists")
    paths = sorted(args.video_dir.glob("*.mp4"), key=lambda p: p.name.casefold())
    excluded = set(args.exclude.read_text(encoding="utf-8").splitlines()) if args.exclude else set()
    excluded = {key.casefold().strip() for key in excluded}
    paths = [p for p in paths if p.stem.casefold() not in excluded]
    if len(paths) < 2:
        parser.error("No usable source clip split")
    rng = np.random.default_rng(261230)
    indexes = rng.permutation(len(paths))[:args.max_clips]
    teacher = session()
    deadline = time.monotonic() + args.seconds
    for directory in ("train", "validation", "test"):
        (args.out / directory).mkdir(parents=True, exist_ok=True)
    seen = set()
    for index in indexes:
        path = paths[index]
        try:
            features, valid = read_features(path, deadline)
        except TimeoutError:
            break
        except ValueError as error:
            print(error, flush=True)
            continue
        with path.open("rb") as source:
            digest = hashlib.file_digest(source, "sha256").hexdigest()
        if digest in seen or not valid.any():
            continue
        seen.add(digest)
        # Hash-based source separation. This does not identify unseen signers.
        bucket = int(digest[:8], 16) % 10
        subset = "test" if bucket < 2 else "validation" if bucket < 4 else "train"
        logits = teacher.run(["logits"], {"features": features[None]})[0][0]
        np.savez_compressed(args.out / subset / f"{digest}.npz",
                            features=features, logits=logits, valid=valid,
                            source_sha256=digest)
        print(f"{subset}: {path.name} ({len(features)} frames)", flush=True)
    if not all(list((args.out / subset).glob("*.npz")) for subset in ("train", "validation", "test")):
        parser.error("Extraction did not yield all three source subsets")


if __name__ == "__main__":
    main()
