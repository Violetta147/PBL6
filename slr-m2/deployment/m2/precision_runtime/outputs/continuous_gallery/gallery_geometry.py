"""Reference geometry shared by training, evaluation, and production."""

import numpy as np
from scipy.special import expit


def unit(vector):
    return vector / np.linalg.norm(vector, axis=1, keepdims=True).clip(min=1e-10)


def nearest_by_class(query, reference, classes, labels):
    cosine = query @ reference.T
    result = np.full((len(query), 400), -np.inf, dtype=cosine.dtype)
    for label in labels:
        sims = cosine[:, classes == label]
        width = min(sims.shape[1], 3)
        result[:, label] = np.partition(sims, -width, axis=1)[:, -width:].mean(axis=1)
    return result


def gallery_signal(reference, query):
    if len(set(reference['signer']) & set(query['signer'])) or set(reference['form']) & set(query['form']):
        raise ValueError('A signer or prompt is shared by the query and reference gallery')
    classes = reference['gold']
    observed = np.unique(classes)
    prototypes = nearest_by_class(query['embedding'], reference['embedding'], classes, observed)
    reliability = np.zeros(400)
    for label in observed:
        distinct = len(np.unique(reference['form'][classes == label]))
        reliability[label] = distinct / (distinct + 3.)
    candidate = np.take_along_axis(prototypes, query['ids'], axis=1)
    other = prototypes.copy()
    np.put_along_axis(other, query['ids'], -np.inf, axis=1)
    nearest_outside = other.max(axis=1, keepdims=True)
    # Missing classes retain the isolated-gallery evidence without a continuous adjustment.
    isolated = query['isolated_similarity']
    delta = np.where(np.isfinite(candidate), (candidate - isolated).clip(-.15, .15), 0.)
    delta *= 20 * reliability[query['ids']]
    represented = np.isfinite(candidate)
    contrast = np.subtract(candidate, nearest_outside, out=np.zeros_like(candidate), where=represented)
    return {'delta': delta, 'support': expit(20 * contrast), 'represented': represented}
