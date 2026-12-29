"""Learn to rank MoonBoard positions from a rectified image and a linked climb."""

import argparse
import itertools
import json
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import cv2 as cv
import numpy as np
import torch
from torch import nn
from torch.nn import functional as F

from prepare import normalized_plane

ROWS = {f"moonboard-{layout}": 18 if layout < 6 else 12 for layout in range(2, 8)}
SIDE = 160
PITCH = 8


class ContextNet(nn.Module):
    def __init__(self):
        super().__init__()
        widths = [3, 8, 16, 24, 32, 40, 40, 32, 24]
        self.conv = nn.ModuleList(
            nn.Sequential(
                nn.Conv2d(source, target, 3, 2 if index < 3 else 1, 1, bias=False),
                nn.BatchNorm2d(target),
            )
            for index, (source, target) in enumerate(itertools.pairwise(widths))
        )
        self.head = nn.Conv2d(widths[-1], 1, 1)

    def forward(self, pixels):
        for block in self.conv:
            pixels = F.relu(block(pixels))
        return self.head(pixels).squeeze(1)


def positions(ids):
    # A1 starts the bottom row. Keep the bottom at output row 18 on both sizes.
    offsets = np.asarray(ids, dtype=int) - 1
    return 18 - offsets // 11, 4 + offsets % 11


def read_training(manifest):
    source = json.loads(manifest.read_text())
    seen = set()
    entries = []
    for row in source["samples"]:
        layout = row["layout"]
        path = (manifest.parent / row["path"]).resolve()
        if row["split"] != "train" or path in seen:
            raise ValueError("Expected distinct training images only")
        seen.add(path)
        if layout not in ROWS or layout not in source["installed"]:
            raise ValueError("Expected a trained MoonBoard layout")
        installed = source["installed"][layout]
        active = row["active"]
        if (
            not active
            or not all(
                type(key) is int and 1 <= key <= ROWS[layout] * 11
                for key in [*installed, *active]
            )
            or len(set(installed)) != len(installed)
            or not set(active).issubset(installed)
        ):
            raise ValueError("Expected installed MoonBoard positions")
        entries.append(
            (layout, path, normalized_plane(row["plane"]), active, installed)
        )
    if not entries:
        raise ValueError("No training images")
    return entries


def sample(entry):
    layout, path, plane, active, installed = entry
    image = cv.imread(str(path), cv.IMREAD_COLOR)
    if image is None:
        raise ValueError(f"Unreadable image: {path}")
    height, width = image.shape[:2]
    rows = ROWS[layout]
    pixels = np.array([[width, 0, -0.5], [0, height, -0.5], [0, 0, 1]])
    # The network sees a little above each LED, towards the hold.
    view = np.array(
        [
            [1 / (11 * PITCH), 0, -3.5 / 11],
            [0, 1 / (rows * PITCH), 1 - 18.83 / rows],
            [0, 0, 1],
        ]
    )
    frame = cv.warpPerspective(
        image,
        pixels @ plane @ view,
        (SIDE, SIDE),
        flags=cv.INTER_LINEAR | cv.WARP_INVERSE_MAP,
    )[:, :, ::-1]
    targets = np.zeros((20, 20), np.float32)
    targets[positions(active)] = 1
    valid = np.zeros_like(targets)
    valid[positions(installed)] = 1
    valid *= frame[::PITCH, ::PITCH].max(-1) > 4
    return frame, targets, valid


def position_bias(layouts, labels, valid):
    # Model the chance of a hold being used even without a picture.
    # The phone receives only the remaining visual evidence.
    bias = np.empty_like(labels)
    for layout in dict.fromkeys(layouts):
        selected = np.asarray(layouts) == layout
        positives = (labels[selected] * valid[selected]).sum(0)
        probability = (positives + 5) / (valid[selected].sum(0) + 100)
        bias[selected] = np.log(probability / (1 - probability))
    return bias


def train(entries, steps, checkpoint):
    torch.manual_seed(1582)
    np.random.seed(7102)
    torch.set_num_threads(4)
    cv.setNumThreads(1)
    device = "mps" if torch.backends.mps.is_available() else "cpu"
    if device == "mps":
        torch.backends.mps.allow_fp16_reduced_precision_reduction = True
    network = ContextNet().to(device, memory_format=torch.channels_last)
    images = np.empty((len(entries), SIDE, SIDE, 3), dtype=np.uint8)
    labels = np.empty((len(entries), 20, 20), np.float32)
    valid = np.empty_like(labels)
    with ThreadPoolExecutor(max_workers=7) as pool:
        for index, (frame, target, mask) in enumerate(pool.map(sample, entries)):
            images[index], labels[index], valid[index] = frame, target, mask
    bias = position_bias([entry[0] for entry in entries], labels, valid)

    def tensor(array):
        return torch.from_numpy(array).to(device=device, dtype=torch.float32)

    optimizer = torch.optim.AdamW(network.parameters(), lr=0.004, weight_decay=0.0003)
    schedule = torch.optim.lr_scheduler.OneCycleLR(
        optimizer, 0.0035, steps, pct_start=0.065, div_factor=6, final_div_factor=12
    )
    batch_size = 80
    for step in range(1, checkpoint + 1):
        chosen = np.random.randint(0, len(entries), size=batch_size)
        frames = (tensor(images[chosen]).permute(0, 3, 1, 2) - 112) / 64
        mask = tensor(valid[chosen])
        # Jitter the grid, gain and colour to tolerate small alignment errors.
        transforms = np.tile(np.eye(2, 3, dtype=np.float32), (batch_size, 1, 1))
        transforms[:, :, :2] += np.random.normal(0, 0.009, (batch_size, 2, 2))
        transforms[:, :, 2] = np.random.uniform(-0.018, 0.018, (batch_size, 2))
        grid = F.affine_grid(tensor(transforms), frames.shape, align_corners=False)
        batch = F.grid_sample(frames, grid, align_corners=False, padding_mode="border")
        batch = batch * tensor(np.random.uniform(0.7, 1.28, (batch_size, 1, 1, 1)))
        batch = batch + tensor(np.random.normal(0, 0.17, (batch_size, 3, 1, 1)))
        optimizer.zero_grad(set_to_none=True)
        logits = network(batch.contiguous(memory_format=torch.channels_last))
        loss = F.binary_cross_entropy_with_logits(
            logits + tensor(bias[chosen]),
            tensor(labels[chosen]),
            weight=mask,
            reduction="sum",
        ) / mask.sum().clamp_min(1)
        loss.backward()
        optimizer.step()
        schedule.step()
        if step % 500 == 0:
            print(step, loss.item(), flush=True)
    return network


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("manifest", type=Path)
    parser.add_argument("destination", type=Path)
    parser.add_argument("--steps", type=int, default=5000)
    parser.add_argument("--checkpoint", type=int)
    args = parser.parse_args()
    stop = args.steps if args.checkpoint is None else args.checkpoint
    if not 1 <= stop <= args.steps:
        parser.error("Expected a checkpoint within the learning schedule")
    model = train(read_training(args.manifest), args.steps, stop)
    torch.save(model.state_dict(), args.destination)
