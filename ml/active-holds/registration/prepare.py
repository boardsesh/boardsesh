"""Prepare the private, labelled train/tuning frames for registration."""

import argparse
import json
import os
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import cv2 as cv
import numpy as np

# Keep the order stable. The first 13 profiles have enough examples to
# export their own coefficients. The rest only inform the shared layers.
PROFILES = [
    "kilter-1",
    "kilter-8",
    "tension-9",
    "tension-10",
    "tension-11",
    "moonboard-2",
    "moonboard-3",
    "moonboard-4",
    "moonboard-5",
    "moonboard-6",
    "moonboard-7",
    "decoy-2",
    "grasshopper-1",
]
LAYOUTS = PROFILES + ["soill-1", "moonboard-1", "decoy-1"]
SIDE = 224


def directory():
    return Path(os.environ["REGISTRATION_DIR"])


def load_samples():
    folder = directory()
    poses = np.load(folder / "poses.npy")
    images = np.memmap(
        folder / "rgb.bin", "uint8", "r", shape=(len(poses), SIDE, SIDE, 3)
    )
    return poses, images


def normalized_plane(transform):
    plane = np.asarray(transform, dtype=np.float64)
    if (
        plane.shape != (3, 3)
        or not np.isfinite(plane).all()
        or abs(plane[2, 2]) < 1e-12
    ):
        raise ValueError("Expected a finite 3 × 3 board transform")
    plane /= plane[2, 2]
    determinant = np.linalg.det(plane)
    if not np.isfinite(determinant) or abs(determinant) < 1e-12:
        raise ValueError("Singular board transform")
    return plane


def read_pose(path, plane):
    # Upright RGB with a known mapping from the canonical board to
    # fractions of image width and height. Letterbox like the phone.
    raw = cv.imread(str(path), cv.IMREAD_COLOR)
    if raw is None:
        raise ValueError(f"Unreadable image: {path}")
    height, width = raw.shape[:2]
    if max(width, height) > 780:
        raw = cv.imread(str(path), cv.IMREAD_REDUCED_COLOR_2)
    ratio = SIDE / max(width, height)
    cols, rows = round(width * ratio), round(height * ratio)
    frame = cv.resize(raw, (cols, rows), interpolation=cv.INTER_AREA)[:, :, ::-1]
    if np.linalg.det(plane) < 0:
        plane = np.array([[-1, 0, 1], [0, 1, 0], [0, 0, 1]]) @ plane
        frame = frame[:, ::-1]
    left, top = (SIDE - cols) // 2, (SIDE - rows) // 2
    plane = np.array([[cols, 0, left], [0, rows, top], [0, 0, 1]]) @ plane
    return frame, left, top, plane


def read_manifest(manifest):
    samples = json.loads(manifest.read_text())
    if {sample["split"] for sample in samples} != {"train", "tune"}:
        raise ValueError("Provide only train and tune partitions")
    splits = {}
    for sample in samples:
        path = (manifest.parent / sample["path"]).resolve()
        if splits.setdefault(path, sample["split"]) != sample["split"]:
            raise ValueError("The same file appears in both train and tune")
        sample["confidence"] = float(sample["confidence"])
        if not 0 <= sample["confidence"] <= 1:
            raise ValueError("Expected a confidence in [0, 1]")
        sample["plane"] = normalized_plane(sample["plane"])
    return samples


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("manifest", type=Path)
    args = parser.parse_args()
    samples = read_manifest(args.manifest)
    folder = directory()
    folder.mkdir(mode=0o700, parents=True)
    cv.setNumThreads(1)
    images = np.memmap(
        folder / "rgb.bin", "uint8", "w+", shape=(len(samples), SIDE, SIDE, 3)
    )
    sizes = np.empty((len(samples), 2), dtype=np.int64)

    def prepare(entry):
        index, sample = entry
        frame, left, top, plane = read_pose(
            args.manifest.parent / sample["path"], sample["plane"]
        )
        images[index, top : top + frame.shape[0], left : left + frame.shape[1]] = frame
        sizes[index] = frame.shape[1], frame.shape[0]
        return [
            LAYOUTS.index(sample["layout"]),
            sample["confidence"],
            float(sample["split"] == "train"),
            *plane.flatten(),
        ]

    with ThreadPoolExecutor(max_workers=8) as pool:
        poses = list(pool.map(prepare, enumerate(samples)))
    images.flush()
    np.save(folder / "sizes.npy", sizes)
    np.save(folder / "poses.npy", np.array(poses))


if __name__ == "__main__":
    main()
