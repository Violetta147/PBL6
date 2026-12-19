"""Correct ordered 07b shortlists using a portable NumPy context model."""

import argparse
import json
from pathlib import Path
import sys

import numpy as np
from scipy.special import erf, logsumexp, softmax

OUTPUTS = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(OUTPUTS / name) for name in ('joint_turn_decoding', 'complementary_verifier')]
from ingestion_guard import IngestionGuard
from lattice_math import exact_marginals

GAP = 400
OFFSETS = np.array((0, 1, 3, 4))
STATES = 4
ORDERS = np.indices((STATES,) * 4).reshape(4, -1).T
EPS = 1e-9
HAS_CONTEXT = 14


def safe_log(p):
    return np.log(np.maximum(p, EPS))


def normalize(positions):
    result = []
    for options in positions:
        known = {}
        for option in options:
            class_id = option.get('class_id', option.get('label_id'))
            value = option['score']
            if (type(class_id) is not int or not 0 <= class_id < GAP or class_id in known
                    or isinstance(value, bool) or not np.isfinite(value) or not 0 <= value <= 1):
                raise ValueError('Expected distinct 07b label IDs and finite probability scores')
            known[class_id] = float(value)
        ranked = sorted(known.items(), key=lambda row: -row[1])[:3]
        result.append([{'class_id': label, 'score': score} for label, score in ranked])
    return result


def encode(positions):
    ids = np.full((len(positions), 3), GAP, dtype=np.int64)
    scores = np.zeros((len(positions), 3), dtype=np.float32)
    for i, pool in enumerate(positions):
        ids[i, :len(pool)] = [item['class_id'] for item in pool]
        scores[i, :len(pool)] = [item['score'] for item in pool]
    return ids, scores


class TurnContext:
    def __init__(self, params):
        self.embedded = params['embedded']
        self.candidate = params['candidate']
        self.first = params['first']
        self.second = params['second']

    def score(self, neighbors, query):
        x = neighbors.reshape(-1, 4 * self.embedded.shape[1]) @ self.first.T
        x = (.5 * x * (1. + erf(x / np.sqrt(2.)))) @ self.second.T
        refined = x.reshape(*neighbors.shape[:-2], self.embedded.shape[1])
        return .15 * np.einsum('...d,...kd->...k', refined, self.candidate[query])

    def local(self, ids, prior):
        weights = np.sqrt(prior) * (ids != GAP)
        pooled = (weights[..., None] * self.embedded[ids]).sum(axis=1)
        pooled *= (np.sqrt(prior.max(axis=1)) / weights.sum(axis=1).clip(min=EPS))[:, None]
        padded = np.pad(pooled, ((2, 2), (0, 0)))
        offsets = np.arange(len(ids))[:, None] + OFFSETS[None]
        return self.score(padded[offsets], ids)

    def lattice(self, ids, prior):
        size = len(ids)
        wide = np.pad(ids, ((0, 0), (0, 1)), constant_values=GAP)
        padded = np.pad(wide, ((2, 2), (0, 0)), constant_values=GAP)
        reliability = np.pad(np.sqrt(prior.max(axis=1)), (2, 2))
        offsets = np.arange(size)[:, None] + OFFSETS[None]
        assigned = padded[offsets[:, None, :], ORDERS[None]]
        neighbors = np.where((assigned != GAP)[..., None], self.embedded[assigned], 0.)
        neighbors *= reliability[offsets][:, None, :, None]
        values = self.score(neighbors, np.broadcast_to(wide[:, None], (*assigned.shape[:2], STATES)))
        allowed = wide != GAP
        gap = ~allowed.any(axis=1)
        allowed[gap, 0] = True
        scores = np.where(allowed[:, None], values, -np.inf)
        context = scores - logsumexp(scores, axis=2, keepdims=True)
        context = np.where(np.isfinite(context), context, 0.)
        context[:, :, -1] = -np.log(3.)
        allowed[~gap, -1] = True
        context[gap] = 0.
        context = np.moveaxis(context.reshape((size,) + (STATES,) * 5), -1, 3)
        padded_allowed = np.pad(allowed, ((2, 2), (0, 0)), constant_values=False)
        padded_allowed[(0, 1, -2, -1), 0] = True
        domain = np.ones(context.shape, dtype=bool)
        for i in range(5):
            target = (size,) + (1,) * i + (STATES,) + (1,) * (4 - i)
            domain &= padded_allowed[i:i + size].reshape(target)
        outside = (1 - prior.sum(axis=1)).clip(.12, .90)
        known = prior * ((1 - outside) / prior.sum(axis=1).clip(min=EPS))[:, None]
        unary = safe_log(np.column_stack((known, outside)))[:, None, None, :, None, None]
        output = []
        for w in (.35, .75, 1.25):
            marginal = exact_marginals(np.where(domain, unary + w * context, -np.inf))
            shortlist = marginal[:, :3].copy()
            shortlist[:, 0] += marginal[:, 3]
            output.append(shortlist)
        return output

    def features(self, positions, quality=None):
        if quality is None:
            quality = np.full(len(positions), .8)
        quality = np.asarray(quality, dtype=float)
        if quality.shape != (len(positions),) or not np.isfinite(quality).all() or np.any((quality < 0) | (quality > 1)):
            raise ValueError('Expected one usable_fraction value in [0, 1] per position')
        if not positions:
            return np.empty((0, 2, 17)), np.empty((0, 3), dtype=bool)
        ids, raw = encode(positions)
        known = ids != GAP
        unary = safe_log(raw)
        local = self.local(ids, raw)
        joint = self.lattice(ids, raw)
        neighbors = np.pad(known[:, 0], (2, 2))
        nearby = np.stack([neighbors[i:i + len(raw)] for i in OFFSETS], axis=1).sum(axis=1)
        parts = []
        for scores in (unary, local, *(safe_log(p) for p in joint)):
            parts.extend((scores[:, 1:], scores[:, 1:] - scores[:, :1]))
        shared = np.column_stack((raw[:, 0], raw.sum(axis=1), quality, nearby, (known[:,0] & (nearby > 0))))
        parts.extend(np.repeat(shared[:, i:i+1], 2, axis=1) for i in range(shared.shape[1]))
        parts.extend((np.tile((0., 1.), (len(raw), 1)),
                      local[:, 1:] * raw[:, :1]))
        return np.stack(parts, axis=2).clip(-20, 20), known


def action_values(distribution, outside_cost):
    repair, overwrite, outside, wrong = distribution.transpose(2, 0, 1)
    return repair / (repair + overwrite + outside_cost * outside + .35 * wrong).clip(min=EPS)


class Corrector:
    def __init__(self, artifact, food_rule=True, visual_policy=None):
        with np.load(artifact, allow_pickle=False) as model:
            settings = json.loads(model['settings'].item())
            self.context = TurnContext({key: model[key] for key in ('embedded', 'candidate', 'first', 'second')})
            self.center, self.scale, self.head = (model[key] for key in ('center','scale','head'))
        if settings['version'] != 1:
            raise ValueError('Unknown sequence corrector artifact version')
        self.threshold = settings['threshold']
        self.outside_cost = settings['outside_cost']
        self.names = {v:k for k,v in settings['labels'].items()}
        self.guard = IngestionGuard(settings['labels'], settings['groups']) if food_rule else None
        if visual_policy is not None and (
            not 0 <= visual_policy['threshold'] <= 1
            or not np.isfinite(visual_policy['weight']) or visual_policy['weight'] < 0
        ):
            raise ValueError('Expected a probability margin threshold and a finite nonnegative context weight')
        self.visual_policy = visual_policy

    def probabilities(self, features):
        return softmax((features - self.center) / self.scale @ self.head[:-1] + self.head[-1], axis=-1)

    def correct(self, record):
        shortlist = normalize(record['candidates'])
        base = [p[0]['class_id'] if p else None for p in shortlist]
        result = base.copy()
        notes = ['retained_top1' if p else 'gap' for p in shortlist]
        if base and self.visual_policy is not None:
            ids, raw = encode(shortlist)
            signal = self.context.local(ids, raw)
            neighbors = np.pad(ids[:, 0] != GAP, (2, 2))
            has_neighbor = neighbors[np.arange(len(ids))[:, None] + OFFSETS].any(axis=1)
            evidence = record['gallery_scores']
            if len(evidence) != len(shortlist):
                raise ValueError('Expected one gallery score array or null per position')
            for i, (pool, gallery) in enumerate(zip(shortlist, evidence, strict=True)):
                if not pool or gallery is None:
                    continue
                scores = np.asarray(gallery, dtype=float)
                if (scores.shape != (len(pool),) or not np.isfinite(scores).all()
                        or np.any(scores < 0) or not np.isclose(scores.sum(), 1., atol=1e-5)):
                    raise ValueError('Gallery scores must be normalized in the original shortlist order')
                if not has_neighbor[i]:
                    notes[i] = 'no_neighboring_candidates'
                    continue
                if len(pool) < 2:
                    continue
                relative = (signal[i, :len(pool)] - signal[i, 0]).clip(-5, 5)
                posterior = softmax(np.log(scores.clip(min=1e-12)) + self.visual_policy['weight'] * relative)
                rank = posterior[1:].argmax() + 1
                if posterior[rank] - posterior[0] > self.visual_policy['threshold']:
                    result[i] = pool[rank]['class_id']
                    notes[i] = 'visual_gallery_and_context'
        elif base:
            features, known = self.context.features(shortlist, record.get('usable_fraction'))
            scores = action_values(self.probabilities(features), self.outside_cost)
            has_neighbor = features[:, 0, HAS_CONTEXT] > .5
            available = np.where(known[:, 1:] & has_neighbor[:, None], scores, -np.inf)
            for i in np.flatnonzero(known[:, 0] & ~has_neighbor):
                notes[i] = 'no_neighboring_candidates'
            rank = available.argmax(axis=1)
            for i in np.flatnonzero(available.max(axis=1) > self.threshold):
                result[i] = shortlist[i][rank[i] + 1]['class_id']
                notes[i] = 'context_score'
        if self.guard:
            guarded = self.guard.correct(shortlist, result)
            notes = ['food_drink_context' if a != b else note for a,b,note in zip(result, guarded, notes, strict=True)]
            result = guarded
        return {'turn_id': record.get('turn_id', record.get('recording_id')),
                'raw_ids': base, 'corrected_ids': result,
                'raw_glosses': [self.names.get(label) for label in base],
                'corrected_glosses': [self.names.get(label) for label in result], 'decision': notes}


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('artifact', type=Path)
    p.add_argument('input', type=Path, help='JSONL turns or - for stdin')
    p.add_argument('--no-food-rule', action='store_true')
    p.add_argument('--visual-policy', type=Path)
    a = p.parse_args()
    visual = json.loads(a.visual_policy.read_text()) if a.visual_policy else None
    model = Corrector(a.artifact, not a.no_food_rule, visual)
    source = sys.stdin if str(a.input) == '-' else a.input.open(encoding='utf-8')
    try:
        for line in source:
            if line.strip():
                print(json.dumps(model.correct(json.loads(line)), ensure_ascii=False))
    finally:
        if source is not sys.stdin:
            source.close()


if __name__ == '__main__':
    main()
