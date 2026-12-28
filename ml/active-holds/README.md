# Find the lit holds on a MoonBoard

The [shared detector](../../packages/shared/active-holds/src) scores one LED position at a time. A classifier trained on linked photos looks for a compact peak in any colour channel against its immediate surroundings. The climb catalogue is only used after detection. New climbs become searchable when the local catalogue updates.

## Try a photo offline

Run these commands from the repository root after installing workspace dependencies.

```sh
mkdir -p .boardsesh/private
vp exec tsx ml/active-holds/pack.ts > .boardsesh/private/lights.html
```

1. Open the HTML file and choose a photo. Select Standard or Mini.
2. Choose two visible rows far apart. For Mini 2020 start at row 2. Tap the holes below A and K on the upper row, then K and A on the lower row. If the board has no lights, choose manual mode first and tap hold centres.
3. Review the rings. Tap a position to correct a miss or remove a reflection. The score is a ranking signal, not a probability.
4. Load a JSON array of single-frame climbs from one matching layout. Each row needs `uuid`, `name` and `frames`, for example `[{"uuid":"example","name":"Example","frames":"p42r42p78r43p188r44"}]`.
5. Check the candidates. Exact means the distinct positions agree. Roles and order are ignored. A partial result lists extra positions for you to check. Multiple climbs can use the same positions.

The lab can copy the same ANY include filter the mobile picker uses. The phone queries its downloaded SQLite catalogue. The lab searches the imported JSON in memory. Both run locally.

For a preloaded private demo, pass a trusted local JSON manifest as the argument to `pack.ts`. Use `layout` (display name), `rows` (12 or 18), `catalogue` (relative file path) and `examples` (an array of the image and grid fields below). The output embeds the complete JPEG bytes including metadata, plus the catalogue. **Keep it private.** Never commit images, manifests, exports, packaged demos or individual climb links.

## Train and check a model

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

Use only authorised images. Treat the linked climb as a starting label. Review captions, mirrored footage, mixed routes and blocked positions. A board with no LEDs has `active: []` even if the post names a climb. Use `ignore` for uncertain positions. Keep related views of one video, gym or camera setup in the same split. The trainer rejects duplicate decoded images. Set aside separate `test` photos before adjusting features or the threshold.

```sh
vp exec tsx ml/active-holds/train.ts .boardsesh/private/cases.json > .boardsesh/private/candidate.ts
vp test run --project active-holds --project active-holds-lab --reporter=agent
```

The CLI prints coefficients to stdout and per-photo counts to stderr. Training uses class-weighted logistic regression. The committed model is a small proof of concept. Evaluate new coefficients on unseen clips before replacing `packages/shared/active-holds/src/model.ts`. The browser and trainer cap the longest dimension at 2048 pixels, while mobile requests a frame up to 1280 pixels. Video compression, tiny emitters, reflections, cropping and camera motion can all affect results. Three high-scoring positions are required for automatic suggestions. Several reflections can still pass that gate. A climber always chooses the result.
