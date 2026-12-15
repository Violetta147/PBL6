#!/usr/bin/env python3
"""Generate and evaluate a synthetic retrieval benchmark from PBL6's 400 gloss labels.

The generated target sentences describe gloss-label order. They are not VSL translations.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import math
import unicodedata
from collections import Counter, defaultdict
from pathlib import Path


HERE = Path(__file__).resolve().parent
VOCAB_PATH = HERE.parents[1] / "slr-m2/models/checkpoints/sl_gcn_bone_07b/07b_bone_seed42/label_map.json"
OUT_DIR = HERE / "generated"
SEED = 20261205
TRAIN_FRACTION = 0.8
TRIPLE_COUNT = 40_000
QUAD_COUNT = 10_000
KNOWN_CONTROL_COUNT = 2_000
SIMILARITY_THRESHOLD = 0.35


def normalize(text: str) -> str:
    return unicodedata.normalize("NFC", text).casefold().strip()


def sha256_bytes(value: bytes) -> str:
    return hashlib.sha256(value).hexdigest()


def read_vocabulary() -> list[str]:
    mapping = json.loads(VOCAB_PATH.read_text(encoding="utf-8-sig"))
    labels = sorted(mapping, key=mapping.get)
    if [mapping[label] for label in labels] != list(range(400)):
        raise ValueError("Expected unique IDs 0 through 399")
    if len({normalize(label) for label in labels}) != 400 or any("|" in label for label in labels):
        raise ValueError("Expected distinct glosses without the input separator")
    return labels


def sequence_key(ids: tuple[int, ...] | list[int]) -> str:
    return ",".join(str(value) for value in ids)


def render_target(labels: list[str], ids: tuple[int, ...]) -> str:
    ordered = " → ".join(f"«{labels[label_id]}»" for label_id in ids)
    return f"Trong benchmark tổng hợp, thứ tự gloss là: {ordered}."


def sequence_id(ids: tuple[int, ...]) -> str:
    return f"n{len(ids)}-" + "-".join(str(value).zfill(3) for value in ids)


def sample_indices(space_size: int, count: int, seed: int, group: str):
    if count > space_size:
        raise ValueError(f"Requested {count} unique samples from a space of {space_size}.")
    digest = hashlib.sha256(f"{seed}|{group}".encode("utf-8")).digest()
    offset = int.from_bytes(digest[:16], "big") % space_size
    step = int.from_bytes(digest[16:], "big") % space_size or 1
    while math.gcd(step, space_size) != 1:
        step = (step + 1) % space_size or 1
    for index in range(count):
        yield (offset + index * step) % space_size


def decode_base_n(index: int, length: int, base: int = 400) -> tuple[int, ...]:
    digits = []
    for _ in range(length):
        digits.append(index % base)
        index //= base
    return tuple(reversed(digits))


def generate_sequences(triple_count: int, quad_count: int, seed: int):
    # All ordered pairs, including repetitions, are generated exhaustively.
    for first in range(400):
        for second in range(400):
            yield (first, second)
    for index in sample_indices(400**3, triple_count, seed, "ordered-triples"):
        yield decode_base_n(index, 3)
    for index in sample_indices(400**4, quad_count, seed, "ordered-quads"):
        yield decode_base_n(index, 4)


def split_sequences(sequences: list[tuple[int, ...]], seed: int):
    by_length: dict[int, list[tuple[int, ...]]] = defaultdict(list)
    for ids in sequences:
        by_length[len(ids)].append(ids)
    train: list[tuple[int, ...]] = []
    test: list[tuple[int, ...]] = []
    for length, group in sorted(by_length.items()):
        ranked = sorted(
            group,
            key=lambda ids: hashlib.sha256(
                f"{seed}|split|{length}|{sequence_key(ids)}".encode("utf-8")
            ).digest(),
        )
        test_count = round(len(ranked) * (1 - TRAIN_FRACTION))
        test.extend(ranked[:test_count])
        train.extend(ranked[test_count:])
    return train, test


def row_for(labels: list[str], ids: tuple[int, ...], input_text: str | None = None) -> dict:
    return {
        "sequence_id": sequence_id(ids),
        "gloss_ids": list(ids),
        "gloss_tokens": [labels[index] for index in ids],
        "gloss_sequence": input_text or " | ".join(labels[index] for index in ids),
        "target_sentence": render_target(labels, ids),
        "target_status": "synthetic_order_description_not_vsl_translation",
    }


def write_jsonl(path: Path, rows: list[dict]) -> str:
    temporary = path.with_suffix(path.suffix + ".tmp")
    with temporary.open("w", encoding="utf-8", newline="\n") as handle:
        for row in rows:
            handle.write(json.dumps(row, ensure_ascii=False, separators=(",", ":")) + "\n")
    temporary.replace(path)
    return sha256_bytes(path.read_bytes())


def build_known_control(labels: list[str], train_sequences: list[tuple[int, ...]], count: int, seed: int):
    by_length: dict[int, list[tuple[int, ...]]] = defaultdict(list)
    for ids in train_sequences:
        by_length[len(ids)].append(ids)
    per_length = {2: count // 2, 3: count * 35 // 100, 4: count - (count // 2) - (count * 35 // 100)}
    chosen: list[tuple[int, ...]] = []
    for length, wanted in per_length.items():
        group = sorted(
            by_length[length],
            key=lambda ids: hashlib.sha256(
                f"{seed}|known-control|{sequence_key(ids)}".encode("utf-8")
            ).digest(),
        )
        chosen.extend(group[:wanted])
    rows = []
    for ids in chosen:
        tokens = [labels[index].lower() for index in ids]
        rows.append(row_for(labels, ids, "  |  ".join(tokens)))
    return rows


def ngrams(tokens: list[str]) -> Counter[str]:
    normalized = [normalize(token) for token in tokens]
    features = [f"1:{token}" for token in normalized]
    features.extend(
        "2:" + json.dumps([left, right], ensure_ascii=False, separators=(",", ":"))
        for left, right in zip(normalized, normalized[1:])
    )
    return Counter(features)


def lcs_length(left: list[int], right: list[int]) -> int:
    previous = [0] * (len(right) + 1)
    for left_item in left:
        current = [0]
        for index, right_item in enumerate(right, start=1):
            if left_item == right_item:
                current.append(previous[index - 1] + 1)
            else:
                current.append(max(previous[index], current[-1]))
        previous = current
    return previous[-1]


def evaluate_split(train_rows: list[dict], test_rows: list[dict], threshold: float) -> dict:
    try:
        import numpy as np
        from sklearn.feature_extraction import DictVectorizer
        from sklearn.preprocessing import normalize as l2_normalize
    except ImportError as error:
        raise RuntimeError("Evaluation needs numpy, scipy, and scikit-learn.") from error

    train_terms = [ngrams(row["gloss_sequence"].split("|")) for row in train_rows]
    test_terms = [ngrams(row["gloss_sequence"].split("|")) for row in test_rows]
    vectorizer = DictVectorizer(dtype=np.float64, sparse=True)
    train_counts = vectorizer.fit_transform(train_terms)
    document_frequency = np.asarray((train_counts > 0).sum(axis=0)).ravel()
    idf = 1.0 + np.log((1.0 + len(train_rows)) / (1.0 + document_frequency))
    train_vectors = train_counts.multiply(idf).tocsr()
    train_vectors = l2_normalize(train_vectors, norm="l2", axis=1)
    train_vectors_t = train_vectors.T.tocsr()

    exact = 0
    accepted = 0
    below_threshold = 0
    tied = 0
    zero_overlap = 0
    similarity_sum = 0.0
    accepted_token_f1 = 0.0
    accepted_order_ratio = 0.0
    accepted_sequence_exact = 0
    chunk_size = 256

    for start in range(0, len(test_rows), chunk_size):
        batch_rows = test_rows[start : start + chunk_size]
        batch_terms = test_terms[start : start + chunk_size]
        query_counts = vectorizer.transform(batch_terms)
        query_vectors = query_counts.multiply(idf).tocsr()
        query_vectors = l2_normalize(query_vectors, norm="l2", axis=1)
        similarities = (query_vectors @ train_vectors_t).tocsr()

        for local_index, test_row in enumerate(batch_rows):
            begin = similarities.indptr[local_index]
            end = similarities.indptr[local_index + 1]
            candidate_indices = similarities.indices[begin:end]
            scores = similarities.data[begin:end]
            if not len(scores):
                zero_overlap += 1
                below_threshold += 1
                continue

            best_position = int(np.argmax(scores))
            best_score = float(scores[best_position])
            similarity_sum += best_score
            if best_score < threshold:
                below_threshold += 1
                continue

            tie_positions = np.flatnonzero(np.abs(scores - best_score) < 1e-9)
            if len(tie_positions) > 1:
                tied += 1
                continue

            accepted += 1
            predicted = train_rows[int(candidate_indices[best_position])]
            if predicted["target_sentence"] == test_row["target_sentence"]:
                exact += 1
            predicted_ids = predicted["gloss_ids"]
            gold_ids = test_row["gloss_ids"]
            overlap = sum((Counter(predicted_ids) & Counter(gold_ids)).values())
            precision = overlap / len(predicted_ids) if predicted_ids else 0.0
            recall = overlap / len(gold_ids) if gold_ids else 0.0
            accepted_token_f1 += (
                2 * precision * recall / (precision + recall)
                if precision + recall
                else 0.0
            )
            accepted_order_ratio += lcs_length(predicted_ids, gold_ids) / len(gold_ids)
            accepted_sequence_exact += int(predicted_ids == gold_ids)

    total = len(test_rows)
    return {
        "examples": total,
        "accepted": accepted,
        "coverage": accepted / total if total else 0.0,
        "abstained_below_threshold": below_threshold,
        "abstained_tie": tied,
        "zero_overlap": zero_overlap,
        "mean_best_cosine": similarity_sum / total if total else 0.0,
        "exact_sentence_accuracy_all": exact / total if total else 0.0,
        "exact_sentence_accuracy_when_answered": exact / accepted if accepted else 0.0,
        "exact_sequence_accuracy_when_answered": accepted_sequence_exact / accepted if accepted else 0.0,
        "mean_gloss_token_f1_when_answered": accepted_token_f1 / accepted if accepted else 0.0,
        "mean_order_preservation_when_answered": accepted_order_ratio / accepted if accepted else 0.0,
        "threshold": threshold,
        "idf_formula": "1 + ln((1 + number_of_train_pairs) / (1 + document_frequency))",
        "features": "unigram + ordered bigram; cosine similarity; threshold and tie abstention",
    }


def generate():
    labels = read_vocabulary()
    sequences = list(generate_sequences(TRIPLE_COUNT, QUAD_COUNT, SEED))
    if len(set(sequences)) != len(sequences):
        raise AssertionError("Duplicate canonical gloss sequences were generated.")
    train_sequences, test_sequences = split_sequences(sequences, SEED)
    if set(train_sequences) & set(test_sequences):
        raise AssertionError("Train/test sequence leakage detected.")
    all_ids = {label_id for ids in sequences for label_id in ids}
    if all_ids != set(range(400)):
        raise AssertionError("Generated data does not cover all 400 gloss labels.")
    train_ids = {label_id for ids in train_sequences for label_id in ids}
    test_ids = {label_id for ids in test_sequences for label_id in ids}
    if train_ids != set(range(400)) or test_ids != set(range(400)):
        raise AssertionError("Each split must cover all 400 gloss labels.")

    train_rows = [row_for(labels, ids) for ids in train_sequences]
    test_rows = [row_for(labels, ids) for ids in test_sequences]
    target_by_sequence = {sequence_key(row["gloss_ids"]): row["target_sentence"] for row in train_rows + test_rows}
    if len(target_by_sequence) != len(sequences):
        raise AssertionError("A canonical sequence has conflicting or duplicate targets.")

    control_rows = build_known_control(labels, train_sequences, KNOWN_CONTROL_COUNT, SEED)
    for row in control_rows:
        key = sequence_key(row["gloss_ids"])
        if target_by_sequence.get(key) != row["target_sentence"]:
            raise AssertionError("Known-sequence control changed the target sentence.")

    OUT_DIR.mkdir(parents=True, exist_ok=True)
    hashes = {
        "train.jsonl": write_jsonl(OUT_DIR / "train.jsonl", train_rows),
        "test.jsonl": write_jsonl(OUT_DIR / "test.jsonl", test_rows),
        "known_control.jsonl": write_jsonl(OUT_DIR / "known_control.jsonl", control_rows),
    }
    expected = json.loads((HERE / "checksums.json").read_text(encoding="utf-8"))
    if hashes != expected:
        raise ValueError(f"Generated data differs from the original benchmark: {hashes}")
    print(f"Verified SHA-256: {len(train_rows)} train, {len(test_rows)} test, "
          f"{len(control_rows)} known control in {OUT_DIR}")
    return train_rows, test_rows, control_rows


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--evaluate", action="store_true", help="Run TF-IDF + 1-NN after generation")
    args = parser.parse_args()
    train, test, controls = generate()
    if args.evaluate:
        results = {
            "method": "TF-IDF unigram + ordered bigram + cosine 1-NN",
            "unseen_test": evaluate_split(train, test, SIMILARITY_THRESHOLD),
            "known_sequence_control": evaluate_split(train, controls, SIMILARITY_THRESHOLD),
        }
        report = OUT_DIR / "benchmark_results.json"
        report.write_text(json.dumps(results, indent=2) + "\n", encoding="utf-8")
        print(report)


if __name__ == "__main__":
    main()
