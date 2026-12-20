"""Replay archived normalized landmarks through the precision-enabled M2 turn worker."""
from __future__ import annotations

import argparse
from collections import deque
import json
from hashlib import file_digest
from pathlib import Path
import time

from fastapi.testclient import TestClient
import numpy as np
import torch

from deployment.m2.classifier import BoneClassifier
from deployment.m2.server import create_app


def read_json(path: Path):
    return json.loads(path.read_text(encoding="utf-8"))


def archived_segment(folder: Path):
    run = folder.parents[1]
    segment = next(event for event in read_json(run / "events.json")
                   if event.get("artifact") == f"segments/{folder.name}")
    timestamps = {row["frame_id"]: row["timestamp"] for row in read_json(run / "frames.json")}
    timeline = np.array([timestamps[key] for key in read_json(folder / "source_frames.json")])
    with np.load(folder / "normalized.npz", allow_pickle=False) as archive:
        arrays = {key: archive[key] for key in ("xy", "usable_mask", "observed_mask", "imputed_mask")}
    arrays["timestamps"] = timeline - timeline[0]
    arrays["frame_indices"] = np.arange(len(timeline))
    arrays["normalization_fallback"] = np.zeros(len(timeline), dtype=bool)
    arrays["association_method"] = np.full((len(timeline), 2), "archived_without_association")
    # The archive retains exact original inputs and only partial pre-adapter landmarks.
    original = folder / "input.npz"
    with original.open("rb") as handle:
        if file_digest(handle, "sha256").hexdigest() != read_json(folder / "prediction.json")["input_sha256"]:
            raise ValueError(f"Archived original 07b input checksum mismatch: {folder}")
    with np.load(original, allow_pickle=False) as archive:
        inputs = [torch.from_numpy(archive[key]).unsqueeze(0) for key in ("x", "real", "time")]
    return segment, arrays, inputs


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archive_manifest", type=Path, help="JSONL with candidates and segment_artifacts")
    parser.add_argument("expected", type=Path, help="JSONL with the frozen standalone decisions")
    args = parser.parse_args()
    torch.set_num_threads(1)
    bone = BoneClassifier(backend="torch", precision_windows=True)
    pending = deque()
    events = []

    def infer(_frames, _timestamps):
        arrays, inputs = pending.popleft()
        return bone._infer(arrays, "archive_replay", torch_inputs=inputs)

    app = create_app(classifier_fn=infer, precision_profile=True, event_listener=events.append)
    manager = app.state.manager
    expected = {row["turn_id"]: row for row in map(json.loads, args.expected.read_text().splitlines())}
    count = 0
    with TestClient(app) as client:
        for record in map(json.loads, args.archive_manifest.read_text().splitlines()):
            events.clear()
            session_id = manager.start_manual_session()
            for path in record["segment_artifacts"]:
                segment, arrays, inputs = archived_segment(Path(path))
                pending.append((arrays, inputs))
                manager._enqueue_work({
                    "kind": "segment", "segment": {**segment, "utterance_id": "0"},
                    "frames": [], "timestamps": [], "enqueued_at": time.perf_counter(),
                })
            # The archive supplies completed boundaries. Exercise the live manual-close endpoint.
            with manager._state_lock:
                manager._utterance_has_segments = True
            started = time.perf_counter()
            resp = client.post("/api/session/utterance/finish",
                               json={"session_id": session_id, "utterance_id": "0"})
            assert resp.is_success, resp.text
            elapsed = (time.perf_counter() - started) * 1000
            snapshot = resp.json()["state"]
            turn, = snapshot["utterances"]
            want = expected[record["turn_id"]]
            correction = turn["correction"]
            assert correction["status"] == "applied", turn
            assert correction["witnessed_segments"] == len(record["candidates"]), turn
            assert correction["decisions"] == want["decision"], turn
            assert turn["revised_glosses"] == want["corrected_glosses"], turn
            assert turn["vietnamese_sentence"] is None
            assert snapshot["glosses"] == turn["segments"]
            assert [event["type"] for event in events if event["type"] in ("gloss_result", "utterance_ready")] == (
                ["gloss_result"] * len(turn["segments"]) + ["utterance_ready"]
            )
            for segment, candidates in zip(turn["segments"], record["candidates"], strict=True):
                top3 = segment["raw"]["top5"][:3]
                assert [row["label_id"] for row in top3] == [row["class_id"] for row in candidates]
                np.testing.assert_allclose([row["score"] for row in top3], [row["score"] for row in candidates],
                                           rtol=1e-3, atol=1e-5)
            manager.stop_session()
            count += len(turn["segments"])
            print(f'{record["turn_id"]} ({len(turn["segments"])} segments, {elapsed:.0f} ms to close) '
                  f'{json.dumps(turn["revised_glosses"], ensure_ascii=False)}', flush=True)
    assert not pending
    print(f"Replayed {count} segments with expected decisions and unchanged raw top-three provenance.")


if __name__ == "__main__":
    main()
