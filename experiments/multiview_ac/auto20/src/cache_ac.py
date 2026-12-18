"""Build resumable, verified cache shards from the published raw release."""
from collections import Counter
import csv
import io
import json
from pathlib import Path
import shutil
import sys
import tarfile
import time

import numpy as np

from data import FIELDS, VIEWS, audit, fingerprint, read, require, save, sha, unpack, repair


def build(config, pilot_only=False):
    release = Path(config["DATA_ROOT"])
    target = Path(config["CACHE_ROOT"])
    scratch = Path(config["LOCAL_ROOT"]) / "raw_v2"
    scratch.mkdir(parents=True, exist_ok=True)
    require((release / "_SUCCESS").is_file(), "Raw release missing _SUCCESS")
    success = read(release / "_SUCCESS")
    require(success["release_sha256"] == sha(release / "release.json") and
            success["sha256sums_sha256"] == sha(release / "SHA256SUMS"),
            "Release publication fingerprint differs")
    spec = read(release / "release.json")
    require(spec["release_id"] == "raw_bank_v2_multiview_20261205", "Unexpected raw release")
    checks = {}
    for line in (release / "SHA256SUMS").read_text().splitlines():
        digest, name = line.split(maxsplit=1)
        checks[name.lstrip("*").strip()] = digest

    def stage(name):
        entry = spec["archives"][name]
        require(checks.get(name) == entry["sha256"], f"Release checksum disagrees: {name}")
        marker = scratch / (name + ".verified.json")
        if not marker.exists() or read(marker) != entry:
            require(shutil.disk_usage(scratch).free > 2 * entry["bytes"], f"Low space for {name}")
            local = scratch / name
            shutil.copyfile(release / name, local)
            unpack(local, scratch, entry["sha256"])
            local.unlink()
            save(marker, entry)

    stage("metadata.tar")
    manifest = scratch / "analysis_manifest.jsonl"
    require(sha(manifest) == spec["analysis_manifest_sha256"], "Manifest checksum mismatch")
    rows = [json.loads(line) for line in manifest.read_text(encoding="utf-8").splitlines()]
    labels_path = scratch / "label_map.json"
    require(sha(labels_path) == spec["label_map_sha256"], "Label checksum mismatch")
    labels = read(labels_path)
    counts = audit(rows, labels, read(scratch / "membership/split_front_v2.json"))
    require(not any(row["curation_status"] == "side_group_pending_semantic_review" for row in rows),
            "Analysis cohort contains side samples pending semantic review")
    print(counts, flush=True)
    print("Exclusions", Counter(row.get("analysis_ineligible_reason") for row in (
        json.loads(line) for line in (scratch / "manifest.jsonl").read_text(encoding="utf-8").splitlines()
    ) if not row["analysis_eligible"]), flush=True)
    policy_path = scratch / "front_policy.json"
    require(sha(policy_path) == spec["front_policy_sha256"], "Preprocessing policy checksum mismatch")
    policy = read(policy_path)
    code = scratch / "code_snapshot"
    for directory in (code / "extraction", code / "preprocessing"):
        sys.path.insert(0, str(directory))
    import multiview_bank
    import pilot

    if pilot_only:
        rows = [next(row for row in rows if row["view"] == view and row["split"] == split
                     and row["crop"] is None) for view in VIEWS for split in ("train", "val")]
        target = target / "pilot"

    contract = {"release": sha(release / "release.json"), "manifest": sha(manifest),
                "policy": sha(policy_path), "labels": sha(labels_path),
                "code": sha(__file__), "schema": 1, "pilot": pilot_only}
    target.mkdir(parents=True, exist_ok=True)
    lock = target / "cache-config.json"
    require(not lock.exists() or read(lock) == contract, "Choose a new cache root")
    save(lock, contract)
    save(target / "labels.json", labels)
    all_shards = []
    started = time.monotonic()
    for view in VIEWS:
        view_rows = [row for row in rows if row["view"] == view]
        if pilot_only:
            required = [name for name in spec["archives"] if name.startswith(f"full_{view}_")]
            # Without a member-to-shard index, locate each pilot member by TAR paths.
            for name in required:
                stage(name)
                if all((scratch / row["full"]["path"]).is_file() for row in view_rows):
                    break
        else:
            for name in spec["archives"]:
                if name.startswith(f"full_{view}_") or name == f"crop_{view}.tar":
                    stage(name)
        for split in ("train", "val", "test"):
            selected = [row for row in view_rows if row["split"] == split]
            for offset in range(0, len(selected), 256):
                subset = selected[offset:offset + 256]
                name = f"{split}-{view}-{offset:06d}"
                receipt = target / (name + ".json")
                artifact = target / (name + ".tar")
                keys = [row["sample_id"] for row in subset]
                if receipt.exists():
                    saved = read(receipt)
                    require(saved["keys"] == keys and sha(artifact) == saved["sha256"],
                            f"Bad existing shard: {artifact}")
                else:
                    local = scratch / (name + ".tar")
                    samples = []
                    with tarfile.open(local, "w") as tar:
                        for row in subset:
                            full, crop, meta = multiview_bank.load_sample(scratch, row)
                            base, qc = pilot.process(full, crop, meta, policy["association"],
                                                     policy["fusion"], policy["pair_guard"])
                            base = repair(base)
                            payload = io.BytesIO()
                            np.savez_compressed(payload, **{k: base[k][:150] for k in FIELDS})
                            entry = tarfile.TarInfo(row["sample_id"] + ".npz")
                            entry.size = payload.tell()
                            payload.seek(0)
                            tar.addfile(entry, payload)
                            samples.append({k: row[k] for k in (
                                "split", "view", "sample_id", "recording_group_id", "signer_id", "label_id"
                            )} | {"missing_hand_fraction": float(1 - base["usable_mask"][:, 8:].mean()),
                                  "normalized_usable_fraction": qc["normalized_usable_fraction"]})
                    digest = sha(local)
                    temp = artifact.with_suffix(".tar.tmp")
                    shutil.copyfile(local, temp)
                    require(sha(temp) == digest, f"Write verification failed: {temp}")
                    temp.replace(artifact)
                    local.unlink()
                    saved = {"file": artifact.name, "sha256": digest, "keys": keys, "samples": samples}
                    save(receipt, saved)
                all_shards.append(saved)
                print(name, len(keys), "clips", flush=True)
    report = {"contract": contract, "counts": counts, "label_sha256": sha(target / "labels.json"),
              "shards": all_shards, "seconds": time.monotonic() - started}
    save(target / "index.json", report)
    samples = [row for shard in all_shards for row in shard["samples"]]
    with (target / "audit_samples.csv").open("w", newline="", encoding="utf-8") as output:
        writer = csv.DictWriter(output, fieldnames=list(samples[0]))
        writer.writeheader()
        writer.writerows(samples)
    save(target / "_SUCCESS", {"index_sha256": sha(target / "index.json")})
