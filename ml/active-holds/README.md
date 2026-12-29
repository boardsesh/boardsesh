# Find lit holds in a board video

The [video importer](../../docs/product/attempt-archive.md#choosing-a-climb) first looks for the selected board on the device. The [shared detector](../../packages/shared/active-holds/src) then scores one position at a time on the aligned frame. It looks for a compact point of light, a coloured rim around a Kilter hold or light across a So iLL hold face. The phone searches the local catalogue. New climbs become searchable when the catalogue updates.

## Ranking a scan

The importer keeps the [strongest signals](../../packages/shared/active-holds/src/light-search.ts) for local ranking. When fewer than three clear lights are visible, the strongest three can qualify together. A bright peak, a minimum score for the third light and a minimum combined score guard against reflections. The normal sensitivity and dim mode still mark different sets.

The [catalogue query](../../packages/mobile/src/db/queries/lit-hold-candidates.ts) checks three of the five strongest signals before decoding the climb. It counts distinct positions, filters out invalid roles and unavailable holds and requires at least two marked positions. The usual search allows two missing model picks. An exact set comes first. Other matches use the sum of capped light weights, a penalty per hold and a bonus in logarithmic bands for ascents at the effective angle. Hand picks always require every selected position. Evaluate exact and tolerant ranking on the same grids, including frames with no picks or no suggestions as misses.

For eight or more automatic marks, the same query can keep fallback candidates when every mark appears in the retained evidence with a score of at least 0.7. Require at least five shared positions, at least half the marks and the same three strong signals among the first five. Sort ordinary candidates ahead of fallback rows before the SQL limit. Discard all fallback rows if either searched direction or the recording history yields an ordinary candidate. This preserves the earlier lists and avoids a second catalogue scan. Compare new lists with empty searches on the same frames, and count new lists that miss the linked climb.

### Recording history

The video roster requests physical board IDs on its usual saved-board read. Keep an ID from the owner’s ascent feed alongside the matching local tick. A single known ID near filming can distinguish two kits on the same layout. Without a nearby tick or display, try the matching session, then the filming day. Conflicting IDs in the same window do not identify the kit. Drop hints known to come from a different kit if the climber changes boards. The selected board and its manual picks stay fixed as the history loads.

For an untouched scan, the importer can also search [a short list of climb IDs](../../packages/mobile/src/lib/which-climb/lit-history.ts) from the signed-in climber’s local logbook and recent board displays. It uses the filming timestamp in the phone’s local time zone. The nearest eligible logs get 10 points, other logs in the session get 6 and logs elsewhere on that day get 3. A named display near filming gets 7 only if one saved board ID and the selected layout, size and sets agree. Use the strongest bonus once per climb.

The short list uses the same visibility, layout and installed hold checks as the catalogue. A climb qualifies with the usual evidence or with two marked positions among the strongest five scoring at least 0.7 each. In the latter case it must include at least half the marks and can omit at most three. A scan with only two marks searches the short list alone. Manual picks always require three positions and every pick must match.

Evaluate this separately using recording times and the history available to the importer. A preview’s linked climb is the evaluation label and cannot supply the history.

### Orientation and ordering

On layouts that support mirroring, untouched scans search both ways. Use the renderer’s reciprocal pairs for the installed holds. Reflect the marked positions and supporting scores together. Each query returns at most five candidates per direction. [Combine the lists](../../packages/mobile/src/lib/which-climb/lit-sides.ts) with exact matches first, deduct four score units for a reflection and keep each climb once in its stronger direction. The phone loads details for at most five climbs. It maps positions back to the video for corrections and keeps the chosen orientation when attaching the climb.

## Automatic alignment

The phone ranks up to four small previews by detail. It checks the sharpest moments first at the regular scan resolution. It prefers a moment with enough lights to search, then a confident grid. A fourth strong light gives the search room for a reflection. With four lights and a confident grid it can stop early. If the lights are off, it keeps the strongest grid for manual picks. A grid that needs review still opens in the editor. Scrubbing asks about just that moment.

For an automatic Kilter Homewall grid that needs review, the phone can [confirm an obscured light](../../packages/shared/active-holds/src/repeated-lights.ts) after choosing the frame. Score each usable moment on its own grid. Two other moments must show the light at normal sensitivity. Each pair of the three moments must agree on four or more lights covering at least two thirds of the larger set. Require a quarter second between each pair of timestamps. Use the decoder's time when available and the requested time otherwise. Estimated timestamps can still refer to the same physical frame.

Keep the chosen marks and raise only positions visible on the chosen grid to the normal threshold. Discard the additions if more than three positions qualify. This can score otherwise skipped alignments but never seeks another frame. Moving a corner or choosing a time explicitly returns to a single frame.

The [registration model](registration/README.md) predicts coordinates for patches of the selected layout. A single perspective transform must explain the patches across the board. Local contrast refines that transform, using only regions with installed holds. A competing row, column or staggered half step can veto automatic acceptance. The scanner and the editor then share the exact same still.

When a distant board is hard to place, the phone can [look closer once](registration/README.md#distant-boards) on each unsuccessful frame. Compare recovered grids separately from the originals. Record how often the extra pass changes which moment wins, and how much time it adds on a phone. The closer view is temporary. A recovered grid opens over the full video frame for the climber to check.

For [partial views](registration/README.md#partial-boards) a second model learns from cropped photos. It reuses the first model's input when the grid is missing or poorly supported. On Kilter Original the scanner also checks for a repeated hold pattern that can move every ring by two columns. Both kinds of recovery open for review.

On [oblique views](registration/README.md#oblique-views) a rough estimate of the angle can help the phone find holds even if it cannot yet place the rings. The phone can try a wider frame and estimate the coordinates once more on a straightened view. It checks the result against the original frame and leaves the rings editable.

The model includes Kilter Original and Homewall, Tension Original and both Tension 2 layouts, MoonBoard layouts 2–7, Decoy Dungeon Trainer and Grasshopper 2020. Decoy Dungeon Trainer, Tension 2 Spray and Mini MoonBoard 2020 always ask the climber to check the rings. They had too few strong matches or too many disagreements in calibration. For the other layouts without trained profiles the phone can suggest an editable grid when it sees four panel edges and enough contrast at the selected holds. An edge match always needs review. The offline HTML lab below uses manual references.

## Try a photo offline

Run these commands from the repository root after installing workspace dependencies.

```sh
mkdir -p .boardsesh/private
vp exec tsx ml/active-holds/pack.ts > .boardsesh/private/lights.html
```

1. Open the HTML file and choose a photo. The default lab offers Standard and Mini MoonBoard grids. For another board, use the mapped manifest below.
2. Choose two visible rows far apart. For Mini 2020 start at row 2. Tap the holes below A and K on the upper row, then K and A on the lower row. If the board has no lights, choose manual mode first and tap hold centres.
3. Review the rings. Tap a position to correct a miss or remove a reflection. Scores show relative strength and are uncalibrated.
4. Load a JSON array of single-frame climbs from one matching layout. Each row needs `uuid`, `name` and `frames`, for example `[{"uuid":"example","name":"Example","frames":"p42r42p78r43p188r44"}]`.
5. Check the candidates. Exact means the distinct positions agree. Roles and order are ignored. A partial result lists extra positions for you to check. Multiple climbs can use the same positions.

The lab can copy the same ANY include filter the mobile picker uses. The phone queries its downloaded SQLite catalogue. The lab searches the imported JSON in memory. Both run locally.

For a preloaded private demo, pass a trusted local JSON manifest as the argument to `pack.ts`. Use `layout` (display name), `rows` (12 or 18), `catalogue` (relative file path) and `examples` (an array of the image and grid fields below). The output embeds the complete JPEG bytes including metadata, plus the catalogue. **Keep it private.** Never commit images, manifests, exports, packaged demos or individual climb links.

### Pack a specific hold map

For Kilter, Tension or any other mapped setup, pass a manifest with a `map` field and omit `rows`. Use a geometry object from the hold picker for that exact board, size and installed sets. The map uses top-left image coordinates. Each reference ID names a real hold, clockwise from the top left. The role numbers must match the catalogue. The example below uses four illustrative positions. The packer validates the map before embedding it.

```json
{
  "layout": "Kilter Original",
  "catalogue": "climbs.json",
  "map": {
    "geometry": {
      "boardWidth": 500,
      "boardHeight": 600,
      "holdTargets": [
        {"id": 1379, "cx": 25, "cy": 25},
        {"id": 1395, "cx": 475, "cy": 25},
        {"id": 1106, "cx": 475, "cy": 575},
        {"id": 1090, "cx": 25, "cy": 575}
      ]
    },
    "references": [1379, 1395, 1106, 1090],
    "lighting": "glow",
    "roles": [12, 13, 14, 15]
  },
  "examples": [{"image": "local.jpg", "anchors": [[60,50],[510,55],[460,590],[80,580]]}]
}
```

Use `glow` for Kilter, `diffuse` for So iLL and `point` for compact LEDs. The browser shows the reference map after Reset. Tap the four corresponding holds in the photo, then check or correct the results. Only a complete link to an encrypted, stripped demo should be shared on a public development host. Keep the raw exports and private manifests local.

Use a separate geometry and catalogue for each layout, even where the dimensions or LED colours match. For a point-light map, `ledPosition` optionally specifies where to tap. Keep all four references on the main panel. Leave the kickboard in the geometry for manual corrections.

| Layout | Layout ID | Lighting | LED position | Catalogue roles |
| --- | --- | --- | --- | --- |
| Kilter Original | 1 | glow | Hold centre | 12–15 |
| Kilter Homewall | 8 | glow | Hold centre | 42–45 |
| Tension Original | 9 | point | `below` | 1–4 |
| Tension 2 Mirror | 10 | point | `inset` | 5–8 |
| Tension 2 Spray | 11 | point | `inset` | 5–8 |

## How the bundled models were trained

The mobile importer also [checks small patches around likely lights](patches/README.md) on the layouts with trained profiles. On Kilter Homewall it looks for yellow feet independently of the first pass. The manual lab and CLI below use the first pass alone.

The training run joined authorised preview images to climb placements by board, layout and climb ID. A link alone does not establish which lights are visible. After aligning a board, the trainer checks for agreement across several positions and masks uncertain positives. The reviewed unlit MoonBoard Mini was held out for a separate check. Training photos without a reliable alignment still contribute through a penalty for different scores under changes in exposure. Each training photo contributes to just one lighting type.

The point and rim models each add 20 rectified units to a linear score. Their training also includes simulated LED measurements to represent small, bright sources. The face model uses regularised logistic regression with a separate brightness check. Only the coefficients and feature code are needed at inference. See the [private training report](https://github.com/boardsesh/boardsesh-science/tree/f1dda93c285656e8ec6160291f51e1cd0b030b2c/evidence/board-lights-2026-12-28) for the split, calibration procedure and per-layout results.

The benchmark measures candidate retrieval on aligned stills. A board can support the picker even where there were few or no suitable examples of that layout. Evaluate on unseen video from each installation. Compression, tiny emitters, reflections, cropping and camera motion can affect results. Several reflections can pass the light checks. A climber always chooses the result.

## Train and check a local baseline

Prepare an array of entries in a private, ignored directory. Pixel coordinates refer to the upright image before resizing. Positions start at A1 = 1, K1 = 11 and A2 = 12. The Mini uses the same numbering. This schema example illustrates the format only.

```json
[{
  "image": "local.jpg",
  "rows": 18,
  "top": 18,
  "bottom": 1,
  "anchors": [[20,20],[420,20],[420,700],[20,700]],
  "active": [11,105,188],
  "ignore": [],
  "split": "train"
}]
```

For mapped samples, replace `rows`, `top` and `bottom` with `geometry`, `references` and `lighting` from the manifest map. Use placement IDs directly, including zero on Woods. Run the trainer separately for `point`, `glow` and `diffuse`. MoonBoard entries default to point lighting.

Use only authorised images. Treat the linked climb as a starting label. Review captions, mirrored footage, mixed routes and blocked positions. A board with no LEDs has `active: []` even if the post names a climb. Use `ignore` for uncertain positions. Keep related views of one video, gym or camera setup in the same split. The trainer rejects duplicate decoded images. Set aside separate `test` photos before adjusting features or the threshold.

```sh
vp exec tsx ml/active-holds/train.ts .boardsesh/private/cases.json > .boardsesh/private/candidate.ts
vp test run --project active-holds --project active-holds-lab --reporter=agent
```

The CLI fits a class-weighted logistic baseline on the supplied labels. It prints coefficients to stdout and per-photo counts to stderr. It omits the full training run's exposure pairs, residual layer and catalogue calibration. Compare candidates against the bundled models before replacing any weights. Tests with artificial lights verify how positions connect to the catalogue. The browser and local trainer cap the longest dimension at 2048 pixels. The catalogue training run and mobile use up to 1280 pixels.
