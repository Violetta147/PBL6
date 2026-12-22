"""Signed ONNX releases for the frozen PBL6 07b input and label contract."""
from __future__ import annotations

import hashlib
import io
import json
import os
import re
import sys
import tarfile
import tempfile
from pathlib import Path

from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PublicKey

ROOT = Path(__file__).resolve().parents[1] / "slr-m2"
HOME = Path(os.environ.get("LOCALAPPDATA", Path.home() / ".local/share")) / "PBL6-STT"
BUNDLE = ROOT / "models/checkpoints/sl_gcn_bone_07b/07b_bone_seed42"
TITLE = "PBL6-SLGCN-07b"
FACTORY = "07b-bundled"
MAX_BYTES = 32 * 1024 * 1024


def digest(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def write_atomic(path: Path, data: bytes) -> None:
    path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    out = tempfile.NamedTemporaryFile(dir=path.parent, delete=False)
    tmp = Path(out.name)
    try:
        with out:
            out.write(data)
            out.flush()
            os.fsync(out.fileno())
        tmp.replace(path)
    finally:
        tmp.unlink(missing_ok=True)


def header(version: str, model: bytes) -> bytes:
    if not re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9._-]{0,47}", version) or version == FACTORY:
        raise ValueError("Bad release version")
    if not 0 < len(model) <= MAX_BYTES - 64:
        raise ValueError("Bad model size")
    return "\n".join((
        "PBL6-ONNX-v1", TITLE, version, digest(model),
        digest((BUNDLE / "label_map.json").read_bytes()),
        digest((BUNDLE / "config.json").read_bytes()),
    )).encode("ascii")


def extract_c1_pair_bundle(model_bytes: bytes, dest_dir: Path) -> dict[str, Path]:
    allowed = {"c1_joint.onnx", "c1_joint_motion.onnx", "label_map.json"}
    extracted: dict[str, Path] = {}
    total_size = 0
    with tarfile.open(fileobj=io.BytesIO(model_bytes), mode="r:gz") as tf:
        for member in tf.getmembers():
            name = member.name.lstrip("./")
            if not member.isfile() or "/" in name or "\\" in name or name not in allowed or name in extracted:
                raise ValueError(f"Unsupported OTA bundle entry: {member.name}")
            total_size += member.size
            if total_size > MAX_BYTES:
                raise ValueError("Extracted OTA bundle too large")
            stream = tf.extractfile(member)
            if stream is None:
                raise ValueError(f"Cannot read OTA entry: {name}")
            data = stream.read()
            out = dest_dir / name
            out.write_bytes(data)
            extracted[name] = out
    if "c1_joint.onnx" not in extracted or "c1_joint_motion.onnx" not in extracted:
        raise ValueError("Missing c1_joint.onnx or c1_joint_motion.onnx in OTA bundle")
    if "label_map.json" in extracted:
        expected = json.loads((BUNDLE / "label_map.json").read_text(encoding="utf-8"))
        actual = json.loads(extracted["label_map.json"].read_text(encoding="utf-8"))
        if actual != expected:
            raise ValueError("OTA bundle label_map.json differs from 07b contract")
    return extracted


def _load_c1_pair(version: str, model_bytes: bytes):
    import numpy as np

    if str(ROOT) not in sys.path:
        sys.path.insert(0, str(ROOT))
    c1_dir = ROOT / "deployment" / "m2" / "c1_pair"
    if not c1_dir.exists():
        c1_dir = Path("/home/pi/PBL6/slr-releases/c1-pair-int8-v1")
    if str(c1_dir) not in sys.path:
        sys.path.insert(0, str(c1_dir))

    import c1_runtime
    from deployment.m2.classifier import LOW_CONFIDENCE_THRESHOLD, deserialize_landmark_arrays

    labels_map = json.loads((BUNDLE / "label_map.json").read_text(encoding="utf-8"))
    labels = {label_id: gloss for gloss, label_id in labels_map.items()}
    adapter = c1_runtime.use_adapter(c1_dir)

    with tempfile.TemporaryDirectory(prefix="pbl6-c1-ota-") as td:
        files = extract_c1_pair_bundle(model_bytes, Path(td))
        sessions = {
            "joint": c1_runtime.open_session(files["c1_joint.onnx"], threads=2),
            "joint_motion": c1_runtime.open_session(files["c1_joint_motion.onnx"], threads=2),
        }

    class C1PairOtaClassifier:
        def __init__(self):
            self.identity = {
                "model_id": "c1-joint-joint-motion-int8",
                "sw_version": version,
                "onnx_sha256": digest(model_bytes),
            }

        def infer_from_arrays(self, arrays, inference_executor="pi_local"):
            inputs = c1_runtime.make_inputs(arrays, sessions, adapter, already_repaired=False)
            _, logits = c1_runtime.forward(sessions, inputs)
            scores = np.exp(logits - np.max(logits))
            scores /= scores.sum()
            top5 = [
                {"label": labels[int(i)], "label_id": int(i), "score": float(scores[i])}
                for i in np.argsort(-scores, kind="stable")[:5]
            ]
            best = top5[0]
            return {
                "top1_label": best["label"],
                "top1_id": best["label_id"],
                "confidence": best["score"],
                "low_confidence": best["score"] < LOW_CONFIDENCE_THRESHOLD,
                "top5": top5,
            }

    candidate = C1PairOtaClassifier()
    sample = deserialize_landmark_arrays((ROOT / "outputs/sample_014159_landmarks.npz").read_bytes())
    if candidate.infer_from_arrays(sample)["top1_label"] != "Dài":
        raise ValueError("Reference clip 014159 failed")
    return candidate


def load_model(version: str, model: bytes | None = None):
    # Only the device imports the recognition runtime. The publisher needs no camera or GPU.
    if model is not None and model[:2] == b"\x1f\x8b":
        return _load_c1_pair(version, model)
    if str(ROOT) not in sys.path:
        sys.path.insert(0, str(ROOT))
    from deployment.m2.classifier import BoneClassifier, deserialize_landmark_arrays

    candidate = BoneClassifier(bundle=BUNDLE, backend="onnx", onnx_bytes=model)
    sample = deserialize_landmark_arrays((ROOT / "outputs/sample_014159_landmarks.npz").read_bytes())
    if candidate.infer_from_arrays(sample)["top1_label"] != "Dài":
        raise ValueError("Reference clip 014159 failed")
    candidate.identity["sw_version"] = version
    return candidate


class Releases:
    """A single atomic pointer records the current and previous signed packages."""

    def __init__(self, directory: Path, public_key: bytes):
        self.directory = directory
        self.pointer = directory / "active.json"
        self.public_key = Ed25519PublicKey.from_public_bytes(public_key)
        self.active = self.previous = self.failed = None
        self.recovered = False

    def package(self, checksum: str) -> Path:
        if not re.fullmatch(r"[0-9a-f]{64}", checksum):
            raise ValueError("Invalid SHA-256")
        return self.directory / (checksum + ".p6m")

    def verify(self, release: dict, data: bytes) -> bytes:
        if digest(data) != release["checksum"]:
            raise ValueError("Package checksum mismatch")
        signature, model = data[:64], data[64:]
        self.public_key.verify(signature, header(release["version"], model))
        return model

    def _load(self, release):
        if release is None:
            return load_model(FACTORY)
        path = self.package(release["checksum"])
        if path.stat().st_size > MAX_BYTES:
            raise ValueError("Package too large")
        return load_model(release["version"], self.verify(release, path.read_bytes()))

    def _select(self, active, previous, failed=None):
        state = {"active": active, "previous": previous, "failed": failed}
        write_atomic(self.pointer, json.dumps(state).encode())
        self.active, self.previous, self.failed = active, previous, failed

    def reject(self, release):
        self._select(self.active, self.previous, release)

    def clear_failure(self):
        self._select(self.active, self.previous)

    def boot(self):
        if not self.pointer.exists():
            return self._load(None)
        try:
            state = json.loads(self.pointer.read_bytes())
            self.active, self.previous, self.failed = state["active"], state["previous"], state.get("failed")
            return self._load(self.active)
        except Exception:
            self.recovered = True
            try:
                fallback = self._load(self.previous)
            except Exception:
                self.previous = None
                fallback = self._load(None)
            self._select(self.previous, None, self.active)
            return fallback

    def prepare(self, release: dict, data: bytes):
        model = self.verify(release, data)
        candidate = load_model(release["version"], model)
        write_atomic(self.package(release["checksum"]), data)
        return candidate

    def activate(self, manager, controller, release: dict, candidate) -> bool:
        def swap():
            self._select(release, self.active)
            controller.bone_classifier = candidate

        return manager.run_if_idle(swap)

    def prune(self):
        keep = {r["checksum"] for r in (self.active, self.previous) if r}
        for path in self.directory.glob("*.p6m"):
            if re.fullmatch("[0-9a-f]{64}", path.stem) and path.stem not in keep:
                path.unlink(missing_ok=True)
