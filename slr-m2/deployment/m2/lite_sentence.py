"""Score a closed camera session against the Lite sentence bank."""

import csv
import math
from pathlib import Path

import numpy as np


class LiteSentenceBank:
    def __init__(self, path: Path, labels: dict[int, str], motion_weight: float = 0.25):
        with path.open(encoding="utf-8", newline="") as stream:
            self.sentences = {
                row[0]: tuple(part.strip() for part in row[2].split("|"))
                for row in list(csv.reader(stream, delimiter="\t"))[1:]
            }
        self.words = sorted({word for sentence in self.sentences.values() for word in sentence})
        ids = {label: index for index, label in labels.items()}
        self.indices = [ids[word] for word in self.words]
        self.motion_weight = motion_weight

    def scores(self, streams) -> dict[str, float]:
        logits = (streams["joint"] + self.motion_weight * streams["joint_motion"]) / (1 + self.motion_weight)
        relative = logits.astype(np.float64) - logits.max()
        if not np.isfinite(relative).all():
            return {}
        normalizer = float(np.log(np.exp(relative).sum()))
        # The full vocabulary sets the reference even in the closed-set demo.
        return {
            word: round(float(-relative[index]) + 0.25 * normalizer, 4)
            for index, word in zip(self.indices, self.words)
            if relative[index] - normalizer >= math.log(0.015)
        }

    @staticmethod
    def _align(sentence, segments):
        table = [[(0.0, ())]]
        for segment in segments:
            cost, _ = table[-1][0]
            table.append([(cost + 1.6, ())])
        for column, word in enumerate(sentence, 1):
            cost, path = table[0][-1]
            table[0].append((cost + 2.9, path + (None,)))
            for row, (segment_id, scores) in enumerate(segments, 1):
                omit_cost, omit_path = table[row][-1]
                skip_cost, skip_path = table[row - 1][column]
                match_cost, match_path = table[row - 1][column - 1]
                table[row].append(min(
                    (omit_cost + 2.9, omit_path + (None,)),
                    (skip_cost + 1.6, skip_path),
                    (match_cost + scores.get(word, math.inf), match_path + (segment_id,)),
                    key=lambda candidate: candidate[0],
                ))
        return table[-1][-1]

    def match(self, records) -> dict | None:
        segments = sorted(
            ((str(item["segment_id"]), item["quality"]["lite_scores"]) for item in records
             if item.get("quality", {}).get("lite_scores")),
            key=lambda item: int(item[0]),
        )
        if not 2 <= len(segments) <= 12:
            return None
        ranking = sorted((self._align(sentence, segments)[0], sample_id, sentence)
                         for sample_id, sentence in self.sentences.items())
        cost, sample_id, sentence = ranking[0]
        _, aligned = self._align(sentence, segments)
        margin = ranking[1][0] - cost if len(ranking) > 1 else math.inf
        inferred = [word for word, segment in zip(sentence, aligned) if segment is None]
        if len(inferred) > (1 if len(sentence) >= 4 else 0) or margin < 0.8:
            return None
        return {
            "sample_id": sample_id,
            "glosses": list(sentence),
            "segment_ids": list(aligned),
            "inferred_glosses": inferred,
        }
