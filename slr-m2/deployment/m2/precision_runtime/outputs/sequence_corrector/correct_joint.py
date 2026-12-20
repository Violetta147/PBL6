"""Run the exported 07b joint edit profile on ordered turns and visual witnesses."""

import argparse
import json
from pathlib import Path
import sys

import numpy as np

from correct_candidates import Corrector, GAP, OFFSETS, OUTPUTS, encode, normalize

sys.path.insert(0, str(OUTPUTS / 'continuous_gallery'))
from precision_policy import apply_semantic, configuration, lexical_agreement, verify_assets, visual_decisions


class JointCorrector:
    def __init__(self, profile, witness, mode, context, *, trace=False):
        if profile['version'].item() != 1 or profile['checkpoint'].item() != witness['model_sha256'].item():
            raise ValueError('Joint profile and visual evidence must use the same frozen 07b checkpoint')
        self.profile = profile
        self.reference = {key: profile[f'reference_{key}'] for key in ('embedding', 'form', 'signer', 'gold')}
        fields = ['ids', 'raw', 'embedding', 'isolated_similarity', 'windows', 'window_valid']
        fields.extend(('boundary_full',) if mode in ('07b_windows', 'precision') else ('gallery', 'motion'))
        self.witness = {field: witness[field] for field in fields}
        if mode == 'full':
            self.witness.update({field: witness[field] for field in
                                 ('boundary_full', 'window_full_winner', 'motion_full',
                                  'uniform_full', 'hard_weighted_full')})
        self.lookup = {key: i for i, key in enumerate(witness['keys'])}
        if len(self.lookup) != len(witness['keys']) or any(len(value) != len(self.lookup) for value in self.witness.values()):
            raise ValueError('Visual evidence contains invalid or repeated position keys')
        if mode == 'precision':
            n = len(self.lookup)
            width = self.reference['embedding'].shape[1]
            shapes = {'ids': (n, 3), 'raw': (n, 3), 'embedding': (n, width),
                      'isolated_similarity': (n, 3), 'windows': (n, 6, 3),
                      'window_valid': (n, 6), 'boundary_full': (n, 6, GAP)}
            if any(value.shape != shapes[name] or not np.isfinite(value).all()
                   for name, value in self.witness.items()):
                raise ValueError('Malformed 07b precision evidence')
            if self.witness['window_valid'].dtype != np.bool_ or not self.witness['window_valid'][:, 0].all():
                raise ValueError('Each 07b witness must have a valid original window')
        self.mode = mode
        self.visual_mode = configuration()['visual_mode'] if mode == 'precision' else mode
        self.context = context.context
        self.names = context.names
        self.guard = context.guard
        self.trace = trace

    def correct(self, record):
        ident = record['turn_id']
        shortlist = normalize(record['candidates'])
        ids, raw = encode(shortlist)
        quality = np.asarray(record.get('usable_fraction', [.8] * len(ids)))
        if quality.shape != (len(ids),) or not np.isfinite(quality).all() or np.any((quality < 0) | (quality > 1)):
            raise ValueError('Expected one usable_fraction value per segment')
        raw_ids = [int(label) if label != GAP else None for label in ids[:, 0]]
        result = raw_ids.copy()
        decisions = ['gap' if label is None else 'missing_visual_evidence' for label in raw_ids]
        probabilities = [None] * len(ids)
        audit = [None] * len(ids)
        neighbors = np.pad(raw[:, 0] > 0, (2, 2))
        count = neighbors[np.arange(len(ids))[:, None] + OFFSETS[None]].sum(axis=1)
        if self.mode == 'precision':
            for j, base in enumerate(raw_ids):
                if base is not None and count[j] == 0:
                    decisions[j] = 'no_neighboring_candidates'
        used = [(j, self.lookup[f'{ident}:{j}']) for j, pool in enumerate(shortlist)
                if len(pool) == 3 and f'{ident}:{j}' in self.lookup]
        if used:
            at, order = map(np.asarray, zip(*used, strict=True))
            data = {name: value[order] for name, value in self.witness.items()}
            if not np.array_equal(ids[at], data['ids']) or not np.allclose(raw[at], data['raw']):
                raise ValueError(f'The original shortlist differs from its visual evidence for {ident}')
            if self.mode != '07b_windows':
                forward = self.context.local(ids, raw)
                forward = (forward - forward[:, :1]).clip(-5, 5)
                data['signals'] = {'forward': forward[at]}
            data.update(quality=quality[at], count=count[at],
                        # Session identity is separate from the annotated public reference gallery.
                        signer=np.full(len(at), f'PBL6:{ident}'), form=np.full(len(at), f'PBL6:{ident}'))
            rejected = np.zeros(len(at), dtype=bool)
            if self.mode == 'precision':
                choices, risk, values, rule = visual_decisions(self.profile, self.reference, data, self.visual_mode)
                rejected = (choices > 0) & ~lexical_agreement(choices, forward[at])
                choices = np.where(rejected, 0, choices)
            else:
                from build_joint_profile import profile_scores, run

                choices, risk = run(self.profile, self.reference, data, self.visual_mode)
                if self.trace:
                    _, scores, rule = profile_scores(self.profile, self.reference, data, self.visual_mode)
                    values = scores[rule['model']]
            if self.trace:
                proposed = values[:, 1:].argmax(axis=1) + 1
                for i, (j, rank) in enumerate(zip(at, proposed, strict=True)):
                    audit[j] = {'visual_proposal_rank': int(rank + 1),
                                'edit_priority': float(values[i, rank] - values[i, 0]),
                                'cutoff': rule['threshold'], 'score_rule': rule['model']}
            for i, (j, selected, posterior, nearby) in enumerate(zip(at, choices, risk, count[at], strict=True)):
                result[j] = int(ids[j, selected])
                probabilities[j] = posterior.tolist()
                decisions[j] = ('visual_lexical_agreement' if self.mode == 'precision' and selected else
                                'joint_profile_edit' if selected else
                                'lexical_disagreement' if rejected[i] else
                                'retained_top1' if nearby else 'no_neighboring_candidates')
        if self.mode == 'precision':
            apply_semantic(shortlist, result, decisions, self.guard)
        response = {'turn_id': ident, 'raw_ids': raw_ids, 'corrected_ids': result, 'decision': decisions,
                'raw_glosses': [self.names.get(item) for item in raw_ids],
                'corrected_glosses': [self.names.get(item) for item in result],
                'outcome_order': ['top1', 'top2', 'top3', 'outside_top3'],
                'outcome_probabilities': probabilities}
        if self.trace:
            response['audit'] = audit
        return response


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ('profile', 'witnesses', 'input'):
        parser.add_argument(name, type=Path)
    parser.add_argument('--mode', choices=('full', 'shortlist', 'visual_counts', '07b_windows', 'precision'), default='full')
    parser.add_argument('--trace', action='store_true')
    parser.add_argument('--context', type=Path, default=Path(__file__).with_name('sequence_corrector.npz'))
    args = parser.parse_args()
    if args.mode == 'precision':
        verify_assets(args.profile, args.context)
    with (np.load(args.profile, allow_pickle=False) as profile,
          np.load(args.witnesses, allow_pickle=False) as witness):
        engine = JointCorrector(profile, witness, args.mode, Corrector(args.context, args.mode == 'precision'), trace=args.trace)
        for line in args.input.read_text().splitlines():
            if line.strip():
                print(json.dumps(engine.correct(json.loads(line)), ensure_ascii=False, allow_nan=False))


if __name__ == '__main__':
    main()
