"""Build edit features from the frozen 07b outputs and reference embeddings."""

import numpy as np
from scipy.special import softmax

from gallery_geometry import gallery_signal


def safe_log(values):
    return np.log(values.clip(min=1e-12))


def evidence(query, use_windows):
    raw = query['raw']
    ids = query['ids']
    observed = query['boundary_full'][:, 0]
    original = np.exp(observed)
    full = original
    local = raw
    agreement = np.eye(3)[raw.argmax(axis=1)]
    count = np.zeros(len(raw))
    if use_windows:
        visible = query['window_valid'][:, 1:]
        count = visible.sum(axis=1)
        windows = np.exp(query['boundary_full'][:, 1:])
        sums = np.where(visible[..., None], windows, 0.).sum(axis=1)
        full = np.where(count[:, None] > 0, sums / count[:, None].clip(min=1), original)
        local = np.take_along_axis(full, ids, axis=1)
        best = query['windows'][:, 1:].argmax(axis=2)
        agreement = ((best[..., None] == np.arange(3)) & visible[..., None]).sum(axis=1)
        agreement = np.where(count[:, None] > 0, agreement / count[:, None].clip(min=1), np.eye(3)[raw.argmax(axis=1)])
    beyond = full.copy()
    np.put_along_axis(beyond, ids, 0., axis=1)
    outside = beyond.max(axis=1)
    full_rank = 1 + (full[:, None] > local[..., None]).sum(axis=2)
    return local, agreement, count, outside, full_rank


def lean_features(reference, query, use_windows, *, use_context=False, use_peak=False):
    if reference is None:
        from evaluate_gallery import cross_gallery

        bank = cross_gallery(query)
    else:
        bank = gallery_signal(reference, query)
    raw = query['raw']
    local, votes, window_count, outside, rank = evidence(query, use_windows)
    raw_log, local_log = safe_log(raw), safe_log(local)
    support = .35 * raw_log + .65 * local_log + bank['delta']
    if use_context:
        forward = query['signals']['forward']
        support += .35 * forward
    if use_peak:
        visible = query['window_valid'][:, 1:]
        peak = np.maximum(np.where(visible[..., None], query['windows'][:, 1:], -np.inf).max(axis=1), raw_log)
        variation = peak - local_log
    combined = softmax(support, axis=1)
    alternatives = combined.copy()
    alternatives[:, 1:] *= (2 * bank['support'][:, 1:]).clip(max=1.)
    proposal = alternatives[:, 1:].argmax(axis=1) + 1
    margin = alternatives[np.arange(len(raw)), proposal] - combined[:, 0]
    shared = [query['quality'], query['count'], raw_log[:, 0], raw.sum(axis=1), local.sum(axis=1),
              safe_log(outside), bank['delta'][:, 0], bank['support'][:, 0], window_count]
    features = []
    for slot in (1, 2):
        columns = [*shared, raw_log[:, slot], raw_log[:, slot] - raw_log[:, 0], local_log[:, slot],
                   local_log[:, slot] - local_log[:, 0], local_log[:, slot] - safe_log(outside),
                   np.log(rank[:, slot]), votes[:, slot], votes[:, 0], bank['delta'][:, slot],
                   bank['support'][:, slot], bank['represented'][:, slot], query['isolated_similarity'][:, slot],
                   alternatives[:, slot] - combined[:, 0], alternatives[:, slot] - alternatives[:, 3 - slot],
                   np.full(len(raw), slot == 2)]
        if use_context:
            columns.append(forward[:, slot])
        if use_peak:
            columns.extend((peak[:, slot], peak[:, slot] - peak[:, 0], variation[:, slot],
                            variation[:, slot] - variation[:, 0]))
        features.append(np.column_stack(columns).clip(-20, 20))
    return np.stack(features, axis=1), proposal, margin
