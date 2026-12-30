"""Assemble the Pi release from the repository and the pinned AUTO20 source ZIP."""

import argparse
import hashlib
import json
from pathlib import Path
import shutil
import tempfile
from zipfile import ZipFile

from serve_c1_pair import MODEL_HASHES, VSL360_HASHES, VSL360_LABEL_SHA


AUTO20_ZIP_SHA256 = "872ba13b872505fbe3c658b9eab7cda946a79184d380e47f5b9c58dd8dbd02d6"
HERE = Path(__file__).resolve().parent
SLR_ROOT = HERE.parents[2]


def sha(path):
    with path.open("rb") as file:
        return hashlib.file_digest(file, "sha256").hexdigest()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--auto20-source", required=True, type=Path)
    parser.add_argument("--out", required=True, type=Path, help="New release directory")
    parser.add_argument("--vsl360", action="store_true", help="Stage the selective INT8 pair")
    args = parser.parse_args()
    if args.out.exists():
        parser.error("--out must be a new directory")
    if sha(args.auto20_source) != AUTO20_ZIP_SHA256:
        parser.error("AUTO20 source ZIP checksum differs from the evaluated release")

    checkpoints = SLR_ROOT / "models" / "checkpoints"
    args.out.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=args.out.parent) as temp:
        release = Path(temp) / "release"
        release.mkdir()
        folder = "c1_vsl360_selective" if args.vsl360 else "c1_pair_int8"
        hashes = VSL360_HASHES if args.vsl360 else MODEL_HASHES
        for stream, expected in hashes.items():
            graph = checkpoints / folder / f"c1_{stream}.onnx"
            if sha(graph) != expected:
                raise ValueError(f"Unexpected graph checksum for {stream}")
            shutil.copyfile(graph, release / graph.name)
        labels = checkpoints / "sl_gcn_bone_07b" / "07b_bone_seed42" / "label_map.json"
        if args.vsl360:
            canonical = json.loads(labels.read_text(encoding="utf-8"))
            labels = checkpoints / folder / "label_map.json"
            kept = json.loads(labels.read_text(encoding="utf-8"))
            if sha(labels) != VSL360_LABEL_SHA or not kept.keys() <= canonical.keys():
                raise ValueError("Invalid VSL360 labels")
        shutil.copyfile(labels, release / labels.name)
        for name in ("serve_c1_pair.py", "c1_runtime.py"):
            shutil.copyfile(HERE / name, release / name)
        with ZipFile(args.auto20_source) as archive:
            archive.extractall(release / "src")
        checksums = [
            f"{sha(path)}  {path.relative_to(release).as_posix()}\n"
            for path in sorted(release.rglob("*")) if path.is_file()
        ]
        (release / "SHA256SUMS").write_text("".join(checksums), encoding="utf-8")
        release.rename(args.out)


if __name__ == "__main__":
    main()
