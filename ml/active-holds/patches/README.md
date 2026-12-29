# Checking individual lights

The importer's first pass measures every visible position. On a supported layout with at least 24 visible positions, a small network checks up to 48 candidates. This leaves room to displace reflections before the catalogue sees the top 24. Combine the original log odds with the patch logit minus 0.5 using weights of 35% and 65% respectively. Keep very strong readings (0.99 or higher) and sharp point lights that might disappear between samples. Positions outside the shortlist start the second pass at zero. Tapping a position is always possible.

A MoonBoard LED can be smaller than a single step in the sampled patch. On these layouts the first network checks 32 candidates. Reorder by the updated scores and centre a second crop on a local peak for up to 16 candidates. Preserve very strong readings and sharp points. Otherwise combine 65% of the updated log odds with 35% of the peak logit minus 0.8. This changes scores alone. Tap positions still use the original grid.

Kilter Homewall gets a second shortlist because pale yellow feet can rank below all the hand lights. Find warm pixels within half the distance to the next hold. Require a rise above at least three quarters of the surrounding ring to reject bare wood. Check up to 32 candidates. For a promising but uncertain rim among the first ten, also check eight offsets a quarter of the spacing along either axis. Subtract 0.7 from those logits. This allows a small displacement at the kickboard without moving the grid. Subtract 3.15 from the best logit before the sigmoid and keep the larger of this and the general score.

## Training inputs

Start with authorised, upright images and independently aligned training planes. Keep the [registration](../registration/README.md) split across all stages, including negative sampling. Do not put tuning images or test images in the training files. Keep the inputs and checkpoints in an ignored private directory.

1. Resize the long side to at most 1,280 pixels. Project installed positions into the image as in the mobile editor. Measure spacing in upright pixels to the nearest visible neighbour, capped at 160. Drop positions below five pixels. Sample equally spaced RGB pixels from a square centred on the projected position, using bilinear interpolation and extending the edge. In the mobile replay, MoonBoard also caps the spacing by one projected step in each direction of the full lattice. That cap applies across empty slots and beyond the crop. The original training patches used nearest visible neighbours alone.
2. For the general model, use a 15 × 15 square with half-width 0.74 times spacing for Kilter and 0.44 for point emitters. Keep the linked positions, the eight strongest first-pass candidates and up to 30 random positions from the same frame, without duplicates. Exclude unreliable registrations and resolve mirrors before sampling. The link gives a weak label, since a hold can be hidden or unlit.
3. For the foot model, take every visible Homewall position. Use a 19 × 19 square with half-width 0.81 times spacing. The centre 15 × 15 crop spans 0.63 times spacing in each direction. Label only foot roles as positive. Other positions, including hand lights, are negatives.
4. For the peak model, use the same sampled positions as the general model on point-light layouts. Shuffle the image groups with seed 501. Choose an integer pixel within 0.28 times the spacing, with the radius bounded to 2–14 pixels. Use the [local contrast rule](../../../packages/shared/active-holds/src/peak-window.ts) over a clipped 5 × 5 window. Sample a 15 × 15 square about that pixel at a step of spacing divided by 38, clamped to 1–2.25 pixels. Keep the original labels, confidences and layout indices. This model is only applied on MoonBoard.

The fitter reads the following files in matching sample order. Each RGB file is a contiguous array of unsigned bytes in sample, row, column, channel order. The label files are numeric NumPy arrays.

| File | Contents |
| --- | --- |
| `layouts.json` | Array of objects like `{"layout":"kilter-8","frames":500}` in embedding order. Count distinct training images per layout. |
| `light.rgb`, `light.npy` | 15 × 15 patches. One row of three numbers per patch giving the active label (0 or 1), confidence in (0, 1] and zero-based layout index. |
| `foot.rgb`, `foot.npy` | 19 × 19 patches. One column of foot labels (0 or 1). |
| `peak.rgb`, `peak.npy` | 15 × 15 patches centred on peaks. Same label format as `light.npy`. |

## Fit and export

Use a new private directory for each fit. The development environment used Python 3.12, NumPy and PyTorch 2.14 on Apple silicon. The same scripts can run on CPU. A short smoke run can pass `--steps 5` to each fit.

```sh
directory=.boardsesh/private/light-patches
python ml/active-holds/patches/fit.py "$directory" light
python ml/active-holds/patches/fit.py "$directory" foot
python ml/active-holds/patches/fit.py "$directory" peak
python ml/active-holds/patches/export.py "$directory" "$directory/candidate.ts"
```

All three models use three unpadded, stride-two 3 × 3 convolutions, then a linear output. The general and peak models use a layout-specific bias. The exporter excludes profiles with fewer than 300 frames, folds batch normalisation into the convolution, and packs signed 8-bit kernels in groups of eight outputs. Only aggregate coefficients belong in [patch-model.ts](../../../packages/shared/active-holds/src/patch-model.ts).

Compare a candidate on the full tuning split using the quantised TypeScript path. Check retrieval, marked feet, extra picks, pale plywood and single-pixel LEDs. Include failed alignments and empty results. Keep the held-out comparison separate. The [private report](https://github.com/boardsesh/boardsesh-science/tree/research/board-led-training/evidence/board-lights-2026-12-28) documents the source snapshot and split.
