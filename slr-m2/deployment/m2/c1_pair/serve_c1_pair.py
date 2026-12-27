"""Run the existing PBL6 split kiosk service with the verified C1 INT8 pair."""

import argparse
import json
from pathlib import Path
import sys
import threading
import time

import numpy as np

from c1_runtime import forward, make_inputs, open_session, read_json, sha256, use_adapter


MODEL_ID = "c1-joint-joint-motion-int8"
MODEL_HASHES = {
    "joint": "c45296add2bcc9d229811b3ab83bcfe29d20653081a8f5d65aed6604ce45b5db",
    "joint_motion": "09e6a605ab500884be47eb8bce455b857e54ec05a2dca1175d6f8339ed6e4fc2",
}


def lexical_summary(streams, top3):
    """Summarize existing C1 logits relative to the fused top-1."""
    summary = {}
    for name in MODEL_HASHES:
        logits = streams.get(name)
        if logits is None or logits.shape != (400,) or not np.isfinite(logits).all():
            return None
        shifted = logits - logits.max()
        logp = shifted - np.log(np.exp(shifted).sum())
        margins = logp[top3[1:]] - logp[top3[0]]
        summary[name] = [float(-(np.exp(logp) * logp).sum()), *margins.tolist()]
    return summary


class C1Pair:
    def __init__(self, release, baseline):
        from deployment.m2.classifier import LOW_CONFIDENCE_THRESHOLD, verify_bundle_utf8

        labels = read_json(release / "label_map.json")
        if labels != verify_bundle_utf8(baseline)["labels"]:
            raise ValueError("C1 gloss IDs differ from the kiosk's 07b gloss IDs")
        self.labels = {label_id: gloss for gloss, label_id in labels.items()}
        self.threshold = LOW_CONFIDENCE_THRESHOLD
        self.adapter = use_adapter(release)
        self.lock = threading.Lock()
        self.sessions = {}
        for stream, digest in MODEL_HASHES.items():
            path = release / f"c1_{stream}.onnx"
            if sha256(path) != digest:
                raise ValueError(f"C1 graph checksum mismatch: {stream}")
            self.sessions[stream] = open_session(path, threads=4)
        self.identity = {
            "model_id": MODEL_ID, "bundle": str(release), "runtime_backend": "onnx",
            "precision": "INT8 QDQ", "streams": list(MODEL_HASHES),
            "stream_weights": {"joint": 1.0, "joint_motion": 0.5},
            "onnx_sha256_by_stream": MODEL_HASHES,
        }

    def infer_from_arrays(self, arrays, inference_executor="pi_local"):
        inputs = make_inputs(arrays, self.sessions, self.adapter, already_repaired=False)
        with self.lock:
            started = time.perf_counter()
            streams, logits = forward(self.sessions, inputs)
            elapsed = time.perf_counter() - started
        if not np.isfinite(logits).all():
            raise ValueError("Non-finite C1 logits")
        scores = np.exp(logits - np.max(logits))
        scores /= scores.sum()
        ranked = np.argsort(-scores, kind="stable")[:5]
        top5 = [{"label": self.labels[int(i)], "label_id": int(i), "score": float(scores[i])}
                for i in ranked]
        best = top5[0]
        frames = len(arrays["xy"])
        summary = lexical_summary(streams, ranked[:3])
        return {
            **({"c1_lexical_v1": summary} if summary is not None else {}),
            "top1_label": best["label"], "top1_id": best["label_id"], "confidence": best["score"],
            "low_confidence": best["score"] < self.threshold, "top5": top5,
            "inference_seconds": elapsed, "inference_executor": inference_executor,
            "inference_backend": "onnx", "source_frames": frames,
            "repeated_positions": max(0, 150 - frames), "truncated_frames": max(0, frames - 150),
        }

    def infer_from_npz_bytes(self, payload, inference_executor="pi_local"):
        from deployment.m2.classifier import deserialize_landmark_arrays

        return self.infer_from_arrays(deserialize_landmark_arrays(payload), inference_executor)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", type=Path, help="Only classify the deployment reference NPZ")
    parser.add_argument("--pose-max-in-flight", type=int, choices=(1, 2), default=2,
                        help="Number of in-flight WebSocket pose frames (1 or 2)")
    args = parser.parse_args()
    # The kiosk service runs with slr-m2 as its working directory.
    sys.path.insert(0, str(Path.cwd()))
    from deployment.m1.common import DEFAULT_BUNDLE
    from deployment.m2.remote_clients import SplitClassifierClient
    from deployment.m2.server import create_app
    import torch

    torch.set_num_threads(4)
    model = C1Pair(Path(__file__).resolve().parent, DEFAULT_BUNDLE)
    if args.check:
        result = model.infer_from_npz_bytes(args.check.read_bytes())
        print(json.dumps({"model": model.identity, "prediction": result}, ensure_ascii=False))
        if result["top1_id"] != 95 or result["top1_label"] != "Dài":
            raise SystemExit("Deployment reference 014159 failed")
        return

    import uvicorn

    vision_url = "http://127.0.0.1:8767"
    controller = SplitClassifierClient(vision_url, bone_classifier=model, mode="pi-split",
                                       fallback_threshold_seconds=0)
    app = create_app(runtime_controller=controller, inference_mode="pi-split",
                     vision_backend_url=vision_url, utterance_rest=4.0,
                     pose_transport="websocket", pose_max_in_flight=args.pose_max_in_flight)
    uvicorn.run(app, host="127.0.0.1", port=8765)


if __name__ == "__main__":
    main()
