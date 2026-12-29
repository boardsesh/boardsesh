"""Reframe an upright photo and its board labels in a smaller viewport."""

import numpy as np


def partial_views(sizes, source, side, rng):
    """Return output-to-input transforms and the valid output rectangles.

    Slice the real photo inside its square padding. A new portrait crop
    needs fresh padding on the left and right, even when the original
    pixels there showed more of the board.
    """
    count = len(sizes)
    # Usually cut across the columns. Also exercise missing top/bottom
    # rows and the closer, squarer views produced by a camera zoom.
    fractions = rng.uniform([0.52, 0.72], [0.85, 1.0], (count, 2))
    vertical = rng.random(count) < 0.3
    fractions[vertical] = fractions[vertical, ::-1]
    crop = np.maximum(1, np.rint(sizes * fractions)).astype(int)
    offset = np.rint((sizes - crop) * rng.beta(0.6, 0.6, (count, 2)))
    start = (source - sizes) // 2 + offset
    extent = np.maximum(
        1, np.rint(side * crop / crop.max(axis=1, keepdims=True))
    ).astype(int)
    padding = (side - extent) // 2
    scale = crop / extent
    transform = np.tile(np.eye(3), (count, 1, 1))
    transform[:, 0, 0] = scale[:, 0]
    transform[:, 1, 1] = scale[:, 1]
    transform[:, :2, 2] = start - padding * scale
    return transform, np.column_stack((padding, padding + extent))


def visible(rectangles, points):
    """Pixel centres inside each [left, top, right, bottom) rectangle."""
    x, y = points[:2]
    left, top, right, bottom = rectangles.T[:, :, None]
    return (x >= left) & (x < right) & (y >= top) & (y < bottom)
