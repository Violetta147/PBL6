"""Small four-outcome head and edit utilities shared by training and production."""

from dataclasses import dataclass

import numpy as np
from scipy.special import expit, log_softmax


def design(data, mean, scale):
    n, _, columns = data.shape
    z = (data - mean) / scale
    forms = np.zeros((n, 4, 3 * (columns + 1)))
    aggregate = z.mean(axis=1)
    forms[:, 0, :columns] = aggregate
    forms[:, 0, columns] = 1
    forms[:, 1:3, columns + 1:2 * columns + 1] = z
    forms[:, 1:3, 2 * columns + 1] = 1
    forms[:, 3, 2 * columns + 2:-1] = aggregate
    forms[:, 3, -1] = 1
    return forms


@dataclass
class JointModel:
    mean: np.ndarray
    scale: np.ndarray
    weights: np.ndarray

    def __call__(self, data):
        return np.exp(log_softmax(design(data, self.mean, self.scale) @ self.weights, axis=1))


def priorities(risk, proposed, margin, allow_switch):
    repair = risk[:, 1:3]
    keep = risk[:, :1]
    outside = risk[:, 3:4]
    wrong_alternative = repair[:, ::-1]
    options = {
        'probability': repair,
        'utility': repair - .75 * keep - .15 * outside - .15 * wrong_alternative,
        'margin': repair - .25 * keep + .35 * (np.arange(1, 3) == proposed[:, None]) * margin[:, None],
        'joint_odds': repair / (repair + keep + .25 * outside + .35 * wrong_alternative).clip(min=1e-9),
    }
    allowed = allow_switch | (np.arange(1, 3) == proposed[:, None])
    baseline = np.zeros(len(proposed))
    return {name: np.column_stack((baseline, np.where(allowed, expit(value), 0)))
            for name, value in options.items()}
