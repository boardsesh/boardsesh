# Locating the selected board

The phone needs the position of the board even when there are no lights. The network predicts where each patch belongs on the selected layout. New climbs only need a catalogue update.

## Input

Keep all photographs, manifests, checkpoints and evaluation records in a private, ignored directory. Start with authorised upright frames, per-layout correspondences and a split decided before fitting. Group copies of the same recording, climb and camera view together. Reserve unseen gyms separately when their identities are known. A climb link establishes neither a perspective transform nor whether the LEDs were on.

Use a JSON array. Each entry has a relative or absolute `path`, a `layout` from [prepare.py](prepare.py), `split` (`train` or `tune`), `confidence` between zero and one and `plane`. Leave test frames out of this manifest. The preparer rejects file paths shared between splits. Detect near duplicates and repeated camera views upstream.

```json
[
  {
    "path": "train/example.jpg",
    "layout": "kilter-1",
    "split": "train",
    "confidence": 1,
    "plane": [[0.62, 0.09, 0.1], [0.01, 0.65, 0.13], [0.01, 0.26, 1]]
  }
]
```

Estimate the 3 × 3 homography from corresponding physical positions across the main panel. Use clockwise corners or a robust fit over distributed points. Keep only verified registrations or reliable offline estimates. The matrix maps canonical board coordinates to fractions of upright image width and height respectively. Divide by the third component after multiplication. Exclude the kickboard and use the same [emitter or hold centres](../../../packages/mobile/src/lib/which-climb/light-guide.ts) as the editor.

- On MoonBoard, map the LED for column `c` (A = 0) and row `r` (bottom = 1) to `((c + 0.5) / 11, 1 - (r - 0.5) / rows)`.
- For catalogue placements `(x, y)`, use `((x - left) / 144, (top - y) / 144)`. Kilter Original uses `(left, top) = (0, 156)`, Tension Original uses `(-24, 156)` and the other learned layouts use `(-72, 144)`. This common rectangle can extend beyond the installed kit, or a large board can extend past it.

## Train and export

Run from the repository root in an isolated Python environment with NumPy, OpenCV and PyTorch. The development run used Python 3.12, NumPy 2.5.5, OpenCV 5.1 and PyTorch 2.14 on Apple silicon. Set `REGISTRATION_DIR` to a **new** private directory. The RGB cache needs about 151 kB per frame. The last command below formats a candidate. Review the measurements before replacing the [bundled parameters](../../../packages/shared/active-holds/src/registration-model.ts).

```sh
export REGISTRATION_DIR="$PWD/.boardsesh/private/registration-run"
python ml/active-holds/registration/prepare.py .boardsesh/private/poses.json
python ml/active-holds/registration/filters.py
python ml/active-holds/registration/homewall.py .boardsesh/private/poses.json "$REGISTRATION_DIR/homewall-model.ts"
python ml/active-holds/registration/contrast.py .boardsesh/private/poses.json "$REGISTRATION_DIR/contrast-model.ts"
python ml/active-holds/registration/train.py --steps 14000
python ml/active-holds/registration/export.py "$REGISTRATION_DIR/candidate.ts"
python ml/active-holds/registration/train.py --partial-from "$REGISTRATION_DIR/grid.pt" --steps 3200
python ml/active-holds/registration/export.py --partial "$REGISTRATION_DIR/partial-board-model.ts"
python ml/active-holds/registration/train.py --rectified-from "$REGISTRATION_DIR/partial.pt" --steps 3000
python ml/active-holds/registration/export.py --rectified "$REGISTRATION_DIR/rectified-board-model.ts"
vp fmt "$REGISTRATION_DIR"/{candidate,homewall-model,contrast-model,partial-board-model,rectified-board-model}.ts
```

The shared model samples training poses with extra weight for underrepresented layouts and higher confidence labels. It learns a board mask and two 25-bin coordinate distributions on 192-pixel letterboxed RGB inputs. The layout embedding offsets the deeper layers. Rotation, zoom, translation, stretch and exposure vary during training. The printed validation values cover up to four batches for monitoring progress. Use the entire tuning split for the decision below.

The contrast estimator averages local differences across training views. Each exported profile needs at least 300 eligible views at confidence 0.70 or higher. Less represented layouts can contribute to the shared weights without receiving a profile. The export folds batch normalisation and layout offsets into the predictor. Kernels and contrast filters use signed eight-bit coefficients. No example frames, paths or individual camera transforms ship with the app.

### Kilter Homewall

On pale panels the gaps can be brighter than the holds. [The second filter](homewall.py) learns from the upright originals whose local contrast has little or negative correlation with the standard Homewall filter (below 0.05). It requires at least 100 distinct training paths at confidence 0.70 or higher. Use the same manifest as the first step. Review the two exports together before updating the [Homewall coefficients](../../../packages/shared/active-holds/src/homewall-model.ts).

If the first fit lacks spatial coverage, scores below 3 for evidence or beats a neighbouring grid by less than 0.12, the phone tries the second filter from the same initial prediction. Both passes use only regions with installed holds. An alternate fit must also show dark bolt centres across the panel to skip review. A near tie can leave the grid unset. Measure these cases separately from confident matches.

### Distant boards

If the original prediction fails to produce a usable plane, the phone can try a closer view once on that frame. This requires a distributed kit and between 10 and 192 predicted board cells out of 576. Centre a 1.43× crop on the mean of the predicted image positions, capping each vote's weight at 0.16. Average nine samples per pixel in a 192 × 192 square. Discard predictions on the padded border and project the others back into the original frame before fitting and checking the plane.

Accept a recovered grid only with evidence of at least 5, local agreement of at least 75% and a margin of at least 0.08 over nearby offsets. Always show this grid for review. The full frame supplies the contrast checks, light scores and tap positions.

### Partial boards

Fine-tune the original checkpoint for 3,200 steps with the same manifest, layout order and train/tune split. Prepare the RGB cache, poses and upright dimensions (`sizes.npy`) together. Keep the original `grid.pt` for the first pass. The [second model](../../../packages/shared/active-holds/src/partial-board-model.ts) uses `partial.pt` and shares the original contrast filters. In half of each training batch, [clip the photo](partial_views.py) before letterboxing, favouring missing columns over missing rows. Apply the same transform to coordinate labels and mask out new padding in both pixels and board membership. Bilinear interpolation at the crop edge can include a neighbouring source pixel.

If placement fails or fewer than 70% of the local patches agree, the phone can try the second model on the original input. A successful distant-board retry takes priority. Require at least 24 predicted cells and a distributed kit. A partial-board recovery needs evidence of at least 5, agreement of at least 75% and a margin of at least 0.04. Replacing a weak original fit also requires a larger margin and over 15% improvement in the placement score. Always ask the climber to check a recovered grid.

On Kilter Original a clipped view can line up on a repeated pattern. For a well-supported but ambiguous grid, compare the installed hold shapes up to two rows and columns away, including staggered offsets. Only move the grid when one offset has a distinct peak and the translated plane passes a fresh check. Show the correction for review.

Measure cropped views and the untouched source set separately. Generate the crops after splitting, keep each original in its own partition, and report missed placements and empty searches in both denominators. Crops and originals are paired observations.

### Oblique views

A rough plane can estimate perspective even when it misses the holds. The phone [samples the frame](../../../packages/shared/active-holds/src/rectified-view.ts) as if looking at that plane straight on, with a 24-pixel border around a 144-pixel square. The [correction network](../../../packages/shared/active-holds/src/rectified-board-model.ts) predicts new correspondences. Map them back through the same plane, discard points outside the original image and check the fit against the original pixels. Only the grid changes. The scanner reads lights on the original frame.

Start from the partial checkpoint and keep the same split. During training [perturb the plane](rectified_views.py) around the centre, including depth, scale, translation and shear. Use the corresponding transform for both the coordinates and the photo. Mask out padding. The monitoring batches use fixed perturbations. Retain checkpoints privately. Seeded GPU training can vary, so compare exported predictions and replay results when retraining.

1. Preserve confident placements and successful closer or partial recoveries. A missing or weak original grid (score below 0.1) can use a rectified prediction from a single rough fit. Only a missing grid can try a second rectified prediction from pooled views. Require at least 24 initial cells and a distributed kit.
2. If there is no grid and no rough plane reaches 0.135 support, try a wider view centred on the predicted board cells at 0.8×. Accept this only with the same evidence, agreement and margin as a partial recovery.
3. Use the rough plane with the highest support for rectification. Require evidence of at least 4, agreement of at least 70% and a margin of at least 0.02. Replacing a weak placement also requires a larger margin and over 35% improvement in score. Every recovery needs review.
4. If no placement survived and fewer than five predictions ran, pool the unrectified views in original frame coordinates. Centre the correspondences and penalise the two depth terms in the least-squares fit. Require distributed inliers and plausible perspective. This estimate can only seed a fresh rectified prediction. Check that prediction against the original pixels with the stricter partial-view thresholds.

There can be up to five predictions on a rejected frame. Measure time on rejected frames as well as successful ones. Check cancellation while resampling and during network inference.

### Different panel colours

The same hold can be lighter or darker than the panel behind it. [Learn two alternate patterns](contrast.py) per layout from the upright training images. Use each file once at confidence 0.70 or above. Sample local contrast on a 72 × 72 grid, discard near-blank views and require at least 300 usable examples. Divide them into thirds by similarity to the primary filter, then cluster the normalised vectors by cosine similarity for up to 18 iterations. Export the groups seeded by the lowest and middle thirds. Each needs at least 80 examples. Downweight cells visible in fewer than half the views.

Only a frame with no accepted grid can use these patterns. Rank the rough planes by network support, including the rectified predictions. Try both patterns on the strongest plane, then the first pattern on the runner-up. Mask out uninstalled patches. Stop at the first distributed fit with evidence of at least 4, agreement of at least 70% and a margin of at least 0.04. Always show this grid for review.

Include up to three extra refinements in the timing check for failed placements. These reuse the frame and prior predictions. They require no extra seek or network inference.

## MoonBoard frames without clear lights

A separate [position model](moon_context.py) uses the checked grid on MoonBoard layouts 2–7. It learns which positions belong to the linked climb. A climber reaching toward a hold can be a clue even when the LED is off. Neither a positive training label nor a high score means a light was observed.

Use the same split and plane convention as above. The private JSON object has `installed` (layout name to array of installed position IDs) and `samples` (training entries with `path`, `layout`, `plane`, `split` and `active`, the array of linked position IDs). Use one installed set per layout, numbering from A1 = 1 to K1 = 11 and then A2 = 12. Only include training images whose linked positions fit their installation.

```sh
python ml/active-holds/registration/moon_context.py .boardsesh/private/moon.json "$REGISTRATION_DIR/context.pt" --steps 5000 --checkpoint 4500
python ml/active-holds/registration/export.py --context "$REGISTRATION_DIR/context.pt" "$REGISTRATION_DIR/moon-context-model.ts"
```

The [phone](../../../packages/shared/active-holds/src/moon-context.ts) samples a 160 × 160 image, keeping the bottom row at the same height on both board sizes. The training loss accounts for position popularity per layout. The exported weights score visual evidence alone. Only positions supported by that model can receive a boost from a relative LED reading. Check the quantised model using the local catalogue. Require two of the five strongest positions and at least 10 points of combined support on the leading climb before offering up to three suggestions. Keep the grid unmarked. Dim mode, manual edits and scans with selected holds bypass this lookup.

## Evaluate a candidate

1. Run the quantised [matcher](../../../packages/shared/active-holds/src/registration.ts) on tuning frames using the actual size and installed hold map. Include examples where the offline estimator failed.
2. Measure the fraction of visible positions mapped closer to a different hold. Use independently marked positions where possible. Treat comparisons to automatic reference fits as a proxy. Disagreements can also come from errors in those references.
3. Choose the minimum network support, local agreement, evidence and advantage over shifted grids on tuning frames. Freeze these settings before checking the test split. Report how many clips skip review, receive an editable suggestion or need manual alignment. Count wrong skips before correction.
4. Score linked climbs in the first three suggestions over eligible lit clips, including misses from failed alignments. Check unlit clips separately for false picks. A still photo cannot test the choice between frames or tell whether every light was visible.
5. Check timing, cancellation and the returned grid on both platforms. Test scrubbing during a scan, moving a corner, changing boards and returning from results.
