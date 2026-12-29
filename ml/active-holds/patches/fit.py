"""Fit the general LED, point peak or Homewall foot scorer."""

import argparse
import json
from pathlib import Path

import numpy as np
import torch
from torch import nn
from torch.nn import functional


class PatchNet(nn.Module):
    def __init__(self, layouts):
        super().__init__()
        self.layers = nn.ModuleList(
            nn.Sequential(
                nn.Conv2d(source, dest, 3, 2, bias=False),
                nn.BatchNorm2d(dest),
            )
            for source, dest in ((3, 16), (16, 24), (24, 32))
        )
        self.offset = None
        if layouts:
            self.offset = nn.Embedding(layouts, 24 + 32)
            nn.init.zeros_(self.offset.weight)
        self.head = nn.Linear(32, 1)

    def forward(self, pixels, layout):
        offsets = self.offset(layout) if self.offset is not None else None
        first = 0
        for index, block in enumerate(self.layers):
            pixels = block(pixels)
            if index and offsets is not None:
                end = first + pixels.size(1)
                pixels = pixels + offsets[:, first:end, None, None]
                first = end
            pixels = functional.relu(pixels)
        return self.head(pixels[:, :, 0, 0])[:, 0]


def hard_negatives(patches):
    """Find warm distractors on training frames, before the jitter crop."""
    across, down = np.meshgrid(np.arange(-9, 10), np.arange(-9, 10))
    distance = (across * across + down * down) / 100
    centre = distance < 0.55
    red, green, blue = np.moveaxis(patches.astype("f"), 3, 0)
    bright = np.minimum(red, green)
    warmth = bright - 0.7 * blue + 0.32 * (green - red)
    background = warmth[:, distance > 0.65].mean(1)
    contrast = (warmth[:, centre] - background[:, None]) * (1 - 0.5 * distance[centre])
    return (
        (warmth[:, centre].max(1) > 64)
        & (contrast.max(1) > 28)
        & (bright[:, centre].max(1) > 145)
    )


def sample_feet(images, labels, rng):
    # Include all other holds in the random draw, including hand lights.
    candidates = np.concatenate(
        [
            hard_negatives(images[start : start + 2000])
            for start in range(0, len(labels), 2000)
        ]
    )
    positive = np.flatnonzero(labels == 1)
    other = np.flatnonzero(labels == 0)
    warm = np.flatnonzero(candidates & (labels == 0))
    if not all(pool.size for pool in (positive, other, warm)):
        raise ValueError("Need lit feet, unmarked holds and warm negatives.")

    def batch():
        indices = np.r_[
            rng.choice(positive, 256), rng.choice(other, 384), rng.choice(warm, 384)
        ]
        left, top = rng.integers(1, 4, size=2) if rng.random() < 0.25 else (2, 2)
        return indices, images[indices, top : top + 15, left : left + 15]

    return batch


def fit(directory, name, steps):
    feet = name == "foot"
    device = "mps" if torch.backends.mps.is_available() else "cpu"
    rng = np.random.default_rng(671 if feet else 3192)
    torch.manual_seed(191 if feet else 8712)
    records = np.load(directory / (name + ".npy"), allow_pickle=False)
    target = records[:, 0].astype("f")
    examples = len(records)
    if not examples or not np.isin(target, (0, 1)).all():
        raise ValueError("Use non-empty binary labels.")
    side = 19 if feet else 15
    path = directory / (name + ".rgb")
    if path.stat().st_size != examples * side * side * 3:
        raise ValueError("Expected one RGB patch per label.")
    images = np.memmap(path, "uint8", "r", shape=(examples, side, side, 3))
    if feet:
        batch = sample_feet(images, target, rng)
        layouts = 0
    else:
        layouts = len(json.loads((directory / "layouts.json").read_text()))
        weight = records[:, 1].astype("f")
        groups = records[:, 2].astype("int64")
        if not np.all((groups >= 0) & (groups < layouts) & (groups == records[:, 2])):
            raise ValueError("Invalid layout index.")
        if not np.all((weight > 0) & (weight <= 1)):
            raise ValueError("Confidence must be in (0,1].")

        def batch():
            indices = rng.integers(examples, size=1024 if name == "peak" else 2048)
            return indices, images[indices]

    model = PatchNet(layouts).to(device, memory_format=torch.channels_last)
    optimizer = torch.optim.AdamW(model.parameters(), lr=0.006, weight_decay=0.001)
    schedule = torch.optim.lr_scheduler.OneCycleLR(
        optimizer,
        0.006,
        steps,
        pct_start=0.08,
        div_factor=5,
        final_div_factor=10,
    )
    for step in range(1, steps + 1):
        indices, pixels = batch()
        image = torch.as_tensor(pixels, device=device).float().permute(0, 3, 1, 2)
        if rng.random() < 0.5:
            image = image.flip(3)
        gain = torch.empty(len(indices), 1, 1, 1, device=device)
        gain.uniform_(*((0.75, 1.1) if feet else (0.72, 1.15)))
        tint = torch.empty(len(indices), 3, 1, 1, device=device).uniform_(-9, 9)
        batch_layout = None if feet else torch.as_tensor(groups[indices], device=device)
        logits = model((image * gain + tint - 112) / 64, batch_layout)
        expected = torch.as_tensor(target[indices], device=device)
        importance = None if feet else torch.as_tensor(weight[indices], device=device)
        loss = functional.binary_cross_entropy_with_logits(
            logits, expected, weight=importance
        )
        optimizer.zero_grad(set_to_none=True)
        loss.backward()
        optimizer.step()
        schedule.step()
        if step % 500 == 0 or step == steps:
            print(name, step, loss.item(), flush=True)
    torch.save(model.state_dict(), directory / (name + ".pt"))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path)
    parser.add_argument("model", choices=["light", "foot", "peak"])
    parser.add_argument("--steps", type=int)
    options = parser.parse_args()
    fit(
        options.directory,
        options.model,
        options.steps or (6200 if options.model == "foot" else 5000),
    )
