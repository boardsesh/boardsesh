"""Train the shared board mask and coordinate distributions."""

import argparse
import itertools
import os
import time
from pathlib import Path

import numpy as np
import torch
from partial_views import partial_views, visible
from prepare import LAYOUTS, directory, load_samples
from prepare import SIDE as SOURCE
from torch import nn
from torch.nn import functional as F

SIDE = 192
BINS = 25


class Net(nn.Module):
    def __init__(self):
        super().__init__()
        widths = [3, 8, 16, 24, 32, 40, 48, 48, 48, 56]
        self.conv = nn.ModuleList(
            nn.Sequential(
                nn.Conv2d(ci, co, 3, 2 if j < 3 else 1, 1, bias=False),
                nn.BatchNorm2d(co),
            )
            for j, (ci, co) in enumerate(itertools.pairwise(widths))
        )
        self.boards = nn.Embedding(len(LAYOUTS), sum(widths[4:]))
        nn.init.normal_(self.boards.weight, std=0.15)
        self.head = nn.Conv2d(widths[-1], BINS * 2 + 1, 1)

    def forward(self, x, layout):
        offsets = self.boards(layout)
        loc = 0
        for j, block in enumerate(self.conv):
            x = block(x)
            if j >= 3:
                x = x + offsets[:, loc : loc + x.size(1), None, None]
                loc += x.size(1)
            x = F.relu(x)
        return self.head(x)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--steps", type=int, default=14000)
    parser.add_argument(
        "--partial-from",
        type=Path,
        help="Fine-tune this checkpoint with cropped and regular views",
    )
    parser.add_argument(
        "--device",
        default="mps"
        if torch.backends.mps.is_available()
        else "cuda"
        if torch.cuda.is_available()
        else "cpu",
    )
    args = parser.parse_args()
    out = directory()
    torch.manual_seed(17)
    np.random.seed(814)
    torch.set_num_threads(3)
    device = args.device
    if device == "mps":
        torch.backends.mps.allow_fp16_reduced_precision_reduction = True
    poses, images = load_samples()
    sizes = np.load(out / "sizes.npy") if args.partial_from else None
    crops = np.random.default_rng(835)
    planes = poses[:, 3:].reshape(-1, 3, 3)
    ids = poses[:, 0].astype(int)
    freq = np.bincount(ids[poses[:, 2] == 1], minlength=len(LAYOUTS))
    sampling = (
        np.power(np.maximum(freq[ids], 300), -0.36)
        * np.clip((poses[:, 1] - 0.45) / 0.35, 0.25, 1)
        * (poses[:, 2] > 0)
    )
    sampling /= sampling.sum()
    val = np.where(poses[:, 2] == 0)[0]
    network = Net().to(device, memory_format=torch.channels_last)
    if args.partial_from:
        network.load_state_dict(
            torch.load(args.partial_from, weights_only=True, map_location="cpu")
        )
    batch_size = 96
    steps = args.steps
    rate = 0.0006 if args.partial_from else 0.004
    optimizer = torch.optim.AdamW(network.parameters(), lr=rate, weight_decay=0.0002)
    scheduler = torch.optim.lr_scheduler.OneCycleLR(
        optimizer, rate, steps, pct_start=0.08, div_factor=6, final_div_factor=10
    )

    def tensor(x):
        return torch.from_numpy(x).to(device=device, dtype=torch.float32)

    y, x = np.mgrid[:SIDE, :SIDE].astype("f")
    # Cell at feature index j sees input pixel centre j*8+.5, through symmetric padded convolutions.
    xy = np.array([x + 0.5, y + 0.5, np.ones_like(x)])
    grid = tensor(xy.reshape(3, -1))
    cell = xy[:, ::8, ::8].reshape(3, -1)
    axis = torch.arange(BINS, device=device)[None, :, None]

    # Transform the plane with the same crop, stretch and rotation as the
    # image. A label outside the board contributes only to the mask loss.
    def batch(indices, train):
        n = len(indices)
        if train:
            theta = np.random.normal(0, 0.048, n)
            scale = (224 / SIDE) * np.exp(np.random.uniform(-0.23, 0.09, n))
            stretch = np.exp(np.random.normal(0, 0.043, n))
            shift = np.random.normal(0, 9, (n, 2))
        else:
            theta = np.zeros(n)
            scale = np.full(n, 224 / SIDE)
            stretch = np.ones(n)
            shift = np.zeros((n, 2))
        transform = np.zeros((n, 3, 3))
        transform[:, 2, 2] = 1
        transform[:, 0, 0] = np.cos(theta) * scale
        transform[:, 0, 1] = -np.sin(theta) * scale * stretch
        transform[:, 1, 1] = transform[:, 0, 0] * stretch
        transform[:, 1, 0] = -transform[:, 0, 1] / stretch
        transform[:, :2, 2] = 112 + shift - transform[:, :2, :2].sum(2) * (SIDE / 2)
        cropped = n // 2 if train and sizes is not None else 0
        if cropped:
            transform[:cropped], rectangles = partial_views(
                sizes[indices[:cropped]], SOURCE, SIDE, crops
            )
        inverse = np.linalg.inv(planes[indices]) @ transform
        proj = inverse @ cell
        uv = proj[:, :2, :] / np.maximum(proj[:, 2:, :], 1e-6)
        mask = ((uv >= 0.01) & (uv <= 0.99)).all(1) & (proj[:, 2, :] > 0)
        if cropped:
            mask[:cropped] &= visible(rectangles, cell)
        cut = (ids[indices] == LAYOUTS.index("tension-9"))[:, None]
        mask &= ~cut | ((uv[:, 0, :] > 0.19) & (uv[:, 0, :] < 0.81))
        mask &= (ids[indices] != LAYOUTS.index("kilter-8"))[:, None] | (
            (uv[:, 0, :] > 0.11) & (uv[:, 0, :] < 0.89)
        )
        coords = tensor(uv.clip(0, 1)) * (BINS - 1)
        keep = tensor(mask)
        img = tensor(images[indices]).permute(0, 3, 1, 2)
        where = (tensor(transform[:, :2, :] / 112) @ grid).transpose(1, 2).reshape(
            n, SIDE, SIDE, 2
        ) - 1
        # Sample before masking. The first and last visible pixel can blend
        # with a neighbour just outside the crop in the same photograph.
        img = F.grid_sample(img, where, align_corners=False)
        if cropped:
            inside = visible(rectangles, xy.reshape(3, -1))
            img[:cropped] *= tensor(inside.reshape(cropped, 1, SIDE, SIDE))
        if train:
            gain = torch.empty((n, 1, 1, 1), device=device).uniform_(0.7, 1.3)
            extra = torch.empty((n, 3, 1, 1), device=device).uniform_(-9, 9)
            img = img * gain + extra
        img = (img - 112.0) / 64
        return img, torch.tensor(ids[indices], device=device), coords, keep

    # One logit for board membership and two 25-bin distributions for
    # horizontal and vertical location, trained only at on-board pixels.
    def loss(indices, train=True):
        frames, layout, targets, mask = batch(indices, train)
        pred = network(frames, layout).flatten(2)
        prob = pred[:, 0, :]
        area = mask.sum() + 1
        loss = (F.softplus(prob) - mask * prob).mean() * 2.5
        errors = []
        for dimension, chunk in enumerate(
            (pred[:, 1 : BINS + 1, :], pred[:, BINS + 1 :, :])
        ):
            target = F.softmax(
                -1.9 * (axis - targets[:, dimension : dimension + 1]) ** 2, dim=1
            )
            loss = (
                loss
                - ((target * F.log_softmax(chunk, dim=1)).sum(1) * mask).sum() / area
            )
            if not train:
                errors.append(
                    ((F.softmax(chunk, dim=1) * axis).sum(1) - targets[:, dimension])
                    ** 2
                )
        if train:
            return loss
        return torch.stack(
            (
                loss,
                (torch.sqrt(errors[0] + errors[1]) * mask).sum() / area,
                ((prob > 0) == (mask > 0)).float().mean(),
            )
        )

    tag = "partial" if args.partial_from else "grid"
    t0 = time.time()
    for step in range(1, steps + 1):
        optimizer.zero_grad(set_to_none=True)
        score = loss(np.random.choice(len(poses), batch_size, p=sampling))
        score.backward()
        optimizer.step()
        scheduler.step()
        if step in (1, 10, 50) or step % 200 == 0 or step == steps:
            network.eval()
            with torch.no_grad():
                metrics = (
                    torch.stack(
                        [
                            loss(val[j : j + batch_size], False)
                            for j in range(0, min(batch_size * 4, len(val)), batch_size)
                        ]
                    )
                    .mean(0)
                    .tolist()
                )
            network.train()
            print(
                step,
                round(time.time() - t0, 2),
                round(score.item(), 4),
                np.round(metrics, 4),
                flush=True,
            )
            torch.save(network.state_dict(), out / (tag + "-new.pt"))
            os.replace(out / (tag + "-new.pt"), out / (tag + ".pt"))


if __name__ == "__main__":
    main()
