"""Train a second coordinate estimate in the space of a rough board fit."""

import numpy as np


def rectified_views(planes, side, rng):
    """Map network pixels to the photograph and the true board plane.

    The phone draws the board in the central 75% of a square. Perturb that
    placement around its centre to simulate translation, scale, shear and
    depth errors in the first estimate. Keep the same error for all cells.
    """
    count = len(planes)
    strength = rng.uniform(0.25, 1.45, (count, 1, 1))
    error = np.tile(np.eye(3), (count, 1, 1))
    error[:, :2, :2] += rng.normal(size=(count, 2, 2)) * 0.093 * strength
    error[:, 2, :2] += rng.normal(size=(count, 2)) * 0.165 * strength[:, 0]
    error[:, :2, 2] = rng.normal(size=(count, 2)) * 0.061 * strength[:, 0]
    scale = 1 / (0.75 * side)
    board = (
        np.array([[1, 0, 0.5], [0, 1, 0.5], [0, 0, 1]])
        @ error
        @ np.array([[scale, 0, -2 / 3], [0, scale, -2 / 3], [0, 0, 1]])
    )
    return planes @ board, board


def photo_mask(transform, cells, sizes, source):
    """Exclude cells projected behind the camera or into letterbox padding."""
    raw = transform @ cells
    locations = raw[:, :2] / np.maximum(raw[:, 2:], 1e-5)
    padding = ((source - sizes) // 2)[:, :, None]
    inside = (locations >= padding) & (locations < padding + sizes[:, :, None])
    return (raw[:, 2] > 0) & inside.all(1)
