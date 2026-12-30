"""Select and remember a paced Pose profile for one Vision host and network."""
import argparse
from collections import deque
import json
import math
from pathlib import Path
import tempfile
import time
from urllib.parse import urlsplit
from uuid import uuid4

def percentile(values, fraction):
    ordered = sorted(values)
    return ordered[max(0, math.ceil(fraction * len(ordered)) - 1)]

LEVELS = (15, 10, 20)
FRAME_COUNT = 32
WARMUP_FRAMES = 6
FALLBACK = 15
DEFAULT_CACHE = Path.home() / ".pbl6" / "vision-profiles.json"


def select_fps(results):
    worst_age = {}
    for fps in sorted({row["fps"] for row in results}):
        trials = [row for row in results if row["fps"] == fps]
        if all(row["received_fps"] >= .9 * fps and row["frame_age_p95_ms"] <= 250
               and row["maximum_gap_ms"] <= 180 for row in trials):
            worst_age[fps] = max(row["frame_age_p95_ms"] for row in trials)
    if not worst_age:
        return None
    best_age = min(worst_age.values())
    return max(fps for fps, age in worst_age.items() if age <= best_age + 40)


def resolve_profile(cache, environment, vision_url, measure, *, refresh=False):
    key = json.dumps([3, environment, vision_url])
    data = json.loads(cache.read_text(encoding="utf-8")) if cache.exists() else {}
    if not refresh and key in data:
        return {**data[key], "source": "cache"}
    results = [measure(fps) for fps in (*LEVELS, *reversed(LEVELS))]
    selected = select_fps(results)
    record = dict(environment=environment, vision_url=vision_url,
                  pose_fps_limit=selected if selected is not None else FALLBACK,
                  pose_max_in_flight=2, evidence=results)
    if selected is None:
        if key in data:
            return {**data[key], "source": "previous", "failed_refresh": results}
        return {**record, "source": "fallback"}
    data[key] = record
    cache.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", dir=cache.parent,
                                     delete=False) as handle:
        json.dump(data, handle, ensure_ascii=False, indent=2)
        staged = Path(handle.name)
    try:
        staged.replace(cache)
    finally:
        staged.unlink(missing_ok=True)
    return {**record, "source": "measured"}


def sample_frames(path):
    import cv2

    capture = cv2.VideoCapture(str(path))
    frames = []
    try:
        # A representative short signing clip typically starts and ends at rest.
        frame_count = capture.get(cv2.CAP_PROP_FRAME_COUNT)
        if math.isfinite(frame_count) and frame_count > 2 * FRAME_COUNT:
            if not capture.set(cv2.CAP_PROP_POS_FRAMES, int(frame_count) // 2):
                raise ValueError("Could not seek to the middle of the calibration clip")
        for _ in range(FRAME_COUNT):
            ok, frame = capture.read()
            if not ok:
                raise ValueError(f"Calibration needs at least {FRAME_COUNT} readable frames")
            frames.append(frame)
    finally:
        capture.release()
    return frames


def paced_probe(vision_url, frames, fps, deadline):
    from deployment.m2.remote_clients import RemotePoseClient

    client = RemotePoseClient(vision_url, timeout=8, transport="websocket",
                              learned_segmentation=True)
    session = f"bench-profile-{uuid4().hex}"
    pending, finished = deque(), []

    def receive():
        seq, due, timing = pending.popleft()
        remaining = deadline - time.perf_counter()
        if remaining <= 0 or client.receive_pose(session, seq, due, timing, wait_seconds=remaining) is None:
            raise TimeoutError("Vision calibration exceeded its time budget")
        finished.append(timing)

    try:
        client.reset(session)
        # Finish warming up this exact socket before starting the capture clock.
        for index, frame in enumerate(frames[:WARMUP_FRAMES]):
            timing = {"captured_at": time.perf_counter()}
            due = client.send_pose_frame(frame, session, ts=index / fps, seq=index + 1,
                                         run_hands=True, timing=timing)
            pending.append((index + 1, due, timing))
            receive()
        finished.clear()

        origin = time.perf_counter()
        for index, frame in enumerate(frames):
            if len(pending) == 2:
                receive()
            target = origin + index / fps
            if time.perf_counter() >= deadline:
                raise TimeoutError("Vision calibration exceeded its time budget")
            time.sleep(max(0., target - time.perf_counter()))
            timing = {"captured_at": target}
            seq = WARMUP_FRAMES + index + 1
            due = client.send_pose_frame(frame, session, ts=(seq - 1) / fps, seq=seq,
                                         run_hands=True, timing=timing)
            pending.append((seq, due, timing))
        while pending:
            receive()
    finally:
        client.close()

    warmed = finished
    arrivals = [r["response_at"] for r in warmed]
    span = arrivals[-1] - arrivals[0]
    if not math.isfinite(span) or span <= 0:
        raise ValueError("Vision reply times are invalid")
    return dict(fps=fps, received_fps=(len(arrivals)-1)/span,
                frame_age_p95_ms=percentile([r["frame_age_ms"] for r in warmed], .95),
                maximum_gap_ms=1000*max(b-a for a,b in zip(arrivals,arrivals[1:])))


def profile_for_environment(vision_url, sample_clip, environment, cache, *, refresh=False):
    frames = None
    deadline = None

    def measure(fps):
        nonlocal frames, deadline
        if frames is None:
            frames = sample_frames(sample_clip)
            deadline = time.perf_counter() + 75
        return paced_probe(vision_url, frames, fps, deadline)

    return resolve_profile(cache, environment, vision_url, measure, refresh=refresh)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("vision_url", help="Vision HTTP LAN endpoint")
    parser.add_argument("sample_clip", type=Path, help="Known short clip from the Lite test suite")
    parser.add_argument("--environment", required=True, help="Stable name for this host and LAN, e.g. minh-nha")
    parser.add_argument("--cache", type=Path, default=DEFAULT_CACHE)
    parser.add_argument("--refresh", action="store_true")
    args = parser.parse_args()
    url = args.vision_url.rstrip("/")
    parts = urlsplit(url)
    if parts.scheme not in ("http", "https") or not parts.hostname or parts.username or parts.query or parts.fragment:
        parser.error("Use a Vision HTTP URL without credentials, query or fragment")
    if not args.environment.strip():
        parser.error("--environment must name the Vision host and LAN")
    try:
        record = profile_for_environment(url, args.sample_clip, args.environment.strip(), args.cache,
                                         refresh=args.refresh)
    except (OSError, ValueError, RuntimeError) as exc:
        parser.exit(1, f"Vision calibration failed: {exc}\n")
    print(json.dumps(record, ensure_ascii=False, indent=2))
