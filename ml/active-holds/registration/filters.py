"""Estimate the contrast at each point of each layout from the training split."""

import cv2 as cv
import numpy as np
from prepare import PROFILES, directory, load_samples


def contrast(gray):
    gray = gray.astype(np.float32)
    diff = []
    for dy, dx in [
        (3, 0),
        (2, 2),
        (0, 3),
        (-2, 2),
        (-3, 0),
        (-2, -2),
        (0, -3),
        (2, -2),
    ]:
        diff.append(gray - np.roll(gray, (dy, dx), (0, 1)))
    return np.sum(diff, axis=0) / (np.abs(diff).sum(axis=0) + 70)


def compute():
    out = directory()
    cv.setNumThreads(1)
    poses, images = load_samples()
    planes = poses[:, 3:].reshape(-1, 3, 3)
    np.random.seed(255)
    means = np.zeros((len(PROFILES), 144, 144), np.float64)
    for k, layout in enumerate(PROFILES):
        eligible = np.flatnonzero(
            (poses[:, 0] == k) & (poses[:, 2] > 0) & (poses[:, 1] >= 0.70)
        )
        if len(eligible) < 300:
            raise ValueError(
                f"{layout} requires more independent training views for these coefficients"
            )
        np.random.shuffle(eligible)
        count = np.zeros(means.shape[1:])
        for i in eligible[:1250]:
            transform = (
                np.array([[1, 0, -0.5], [0, 1, -0.5], [0, 0, 1]])
                @ planes[i]
                @ np.diag([1 / 144, 1 / 144, 1])
            )
            gray = cv.cvtColor(images[i], cv.COLOR_RGB2GRAY)
            view = cv.warpPerspective(
                gray,
                transform,
                (144, 144),
                flags=cv.INTER_LINEAR | cv.WARP_INVERSE_MAP,
                borderMode=cv.BORDER_CONSTANT,
            )
            valid = cv.erode((view > 4).astype(np.uint8), np.ones((7, 7), np.uint8)) > 0
            means[k] += contrast(view) * valid
            count += valid
        means[k] /= np.maximum(count, 0.26 * min(len(eligible), 1250))
        means[k, :3, :] = means[k, -3:, :] = means[k, :, :3] = means[k, :, -3:] = 0
        if layout == "tension-9":
            means[k, :, :31] = means[k, :, -31:] = 0
        if layout == "kilter-8":
            means[k, :, :20] = means[k, :, -20:] = 0
        print(
            k,
            len(eligible),
            np.round(np.percentile(abs(means[k]), [50, 75, 95, 100]), 3),
            flush=True,
        )
    np.save(out / "filters.npy", means)


if __name__ == "__main__":
    compute()
