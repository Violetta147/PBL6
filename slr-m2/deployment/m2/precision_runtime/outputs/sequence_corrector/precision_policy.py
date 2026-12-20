"""Frozen classroom-independent agreement and semantic checks."""

import json
from hashlib import file_digest
from pathlib import Path

import numpy as np

from joint_model import JointModel, priorities
from lean_features import lean_features

PROFILE = Path(__file__).with_name('precision_profile.json')


def configuration():
    data = json.loads(PROFILE.read_text(encoding='utf-8'))
    if data['version'] != 1:
        raise ValueError('Unsupported precision profile version')
    return data


def verify_assets(visual, lexical):
    pinned = configuration()
    for purpose, path in (('visual', visual), ('lexical', lexical)):
        with path.open('rb') as data:
            if file_digest(data, 'sha256').hexdigest() != pinned[f'{purpose}_profile_sha256']:
                raise ValueError(f'The {purpose} profile differs from the frozen precision profile')


def lexical_agreement(visual_rank, forward):
    """The proposed alternative must uniquely beat the other original choices."""
    order = np.arange(len(visual_rank))
    own = forward[order, visual_rank]
    competing = forward.copy()
    competing[order, visual_rank] = -np.inf
    return (visual_rank > 0) & (own - competing.max(axis=1) > 0)


def visual_decisions(profile, reference, data, mode):
    x, candidate, margin = lean_features(reference, data, True, use_peak=True)
    model = JointModel(*(profile[f'{mode}_{key}'] for key in ('mean', 'scale', 'weights')))
    risk = model(x)
    rule = json.loads(profile['rules'].item())[mode]
    scores = priorities(risk, candidate, margin, True)[rule['model']]
    proposed = scores[:, 1:].argmax(axis=1) + 1
    priority = scores[np.arange(len(proposed)), proposed] - scores[:, 0]
    selected = (data['count'] > 0) & (priority > rule['threshold'])
    return np.where(selected, proposed, 0), risk, scores, rule


def apply_semantic(shortlist, result, decisions, guard):
    if guard is None:
        return
    proposed = guard.correct(shortlist)
    for i, (pool, target) in enumerate(zip(shortlist, proposed, strict=True)):
        if pool and pool[0]['class_id'] != target:
            result[i] = target
            decisions[i] = 'food_drink_context'
