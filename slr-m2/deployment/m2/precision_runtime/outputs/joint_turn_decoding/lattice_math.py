"""Exact inference over an ordered sequence of local gloss factors."""

import numpy as np
from scipy.special import logsumexp, softmax


def exact_marginals(factors, maximization=False):
    """Return exact candidate marginals for a sequence of five-position factors."""
    reducer = np.max if maximization else logsumexp
    size = len(factors)
    shape = (factors.shape[-1],) * 4
    left = [np.zeros(shape)]
    for value in factors:
        left.append(reducer(left[-1][..., None] + value, axis=0))
    right = [None] * size + [np.zeros(shape)]
    for i in range(size - 1, -1, -1):
        right[i] = reducer(factors[i] + right[i + 1][None], axis=-1)
    result = np.stack([
        reducer(left[i][..., None] + factors[i] + right[i + 1][None], axis=(0, 1, 3, 4))
        for i in range(size)
    ])
    return softmax(result, axis=1)
