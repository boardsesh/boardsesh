# Exporting a comparison: the native half

What the phone has to do so that a comparison can be shared ([Compare tries](compare-tries.md#sharing), #9361).
iOS has it. Android is still to come, and needs a new native build too: the button appears on a platform as soon as
its module has `composePair`.

## The contract

`packages/mobile/modules/video-cut/src/pair.ts` has the types and says what every number means. It is the source of
truth; this page says why. Two new functions on the existing `BoardseshVideoCut` module:

```ts
composePair(id: string, request: PairRequest): Promise<VideoCutResult>;
saveVideo(uri: string): Promise<void>;
```

**The native side is a plain compositor.** It knows nothing about moves, Split, Ghost or the mark. JS works those
out, so they can change without a build. Resist adding a mode.

- **Life cycle**: as `edit`. `reserveCut()` gives the id, `onCutProgress` carries `{ id, fraction }` and never goes
  back, `cancelCut(id)` stops it, also before it began. `fraction` is the frames written out of N.
- **A cancel after the end does nothing, and must not delete the finished file.** JS calls `cancelCut` in a `finally`,
  so it comes after every export, also one that worked.
- **Result**: a new file in the module's own cache folder, which the caller owns. A failure or a cancel leaves no
  part of a file. `seconds` has to be within 100 ms of `request.seconds`, or JS throws the file away.
- **Errors**: the codes of `VideoCutErrorCode`. `ERR_SOURCE` for either video that can't be read, `ERR_LAYER` for a
  picture that can't, `ERR_NO_SPACE`, `ERR_CANCELLED`, and `ERR_CUT` when the phone fails to decode both or to encode.
  `ERR_UNSUPPORTED` is for a phone that can never make this video: JS says so and doesn't offer another go.
  `saveVideo` rejects with `ERR_PERMISSION` when the climber said no, and with `ERR_NO_SPACE`. Only `saveVideo` has
  `ERR_PERMISSION`, so it is not in `VideoCutErrorCode`.
- **Sources**: resolve `sourceUri` the way `cut` does. A side can be a file in our folders or a video that stays in
  the climber's photos. On iOS those are lent through `OpenVideos.shared.asset(for:)`, on Android `VideoCutSource`
  takes the `content://` one. `BorrowedCompare` holds both open while this runs. The same video may be on both sides.

### Space

Everything is a share from 0 to 1, with the top left as 0, 0.

1. Make the source upright: apply `preferredTransform` or the rotation tag, mirrored ones too, and the clean aperture
   and pixel aspect. The size is then what `VideoCutResult.width` and `height` say for a cut. `crop` is a part of that.
2. Mirror that part left to right when `flipped`.
3. Stretch it to fill `frame` exactly. Both have the same shape to within a pixel: `export-plan.test.ts` holds the plan
   to that. `composePair` can't check it, because a request doesn't say how large the sources are.
4. Apply the keyframe around the middle of `frame`: scale, then turn clockwise, then move. `x` is a share of the
   canvas width and `y` of its height.
5. Draw it with the keyframe's opacity, only inside `clip`. The clip stays put.

Rects can fall between pixels. Don't snap them. If a platform has to, it rounds the four edges and not the sizes.

Order: black, `sides[0]`, `sides[1]`, then the layers. Layers go over the whole canvas and no `clip` touches them. They
are PNGs with straight alpha, as in `cutVideo`.

Between two keyframes all six values go in a straight line. Before the first and after the last they stand still. With
two at the same `at`, the later one in the list counts from that time on. `turn` is a plain number: 350 to 10 goes back
through 180 and doesn't wrap. An empty list is the same as none: opaque, and in `frame`.

### Time

- All times are seconds. `at` is on the clock of the finished video. `from` and `to` are presentation times of the
  source as a player reports them. A video track can start later than 0: don't subtract that. A time before the first
  frame shows the first frame.
- There are `N = max(1, round(seconds * 30))` output frames, and frame `n` is at `n / 30`.
- A segment covers `at` up to, and not including, `at + seconds`. The last one takes everything after it.
- The source time is `min(to, from + (time - at))`. Show the frame with the largest presentation time that is not later
  than that plus 1 ms. That is what a paused player shows, and one frame off looks like a twitch.
- **On the first output frame of a hold, advance to the frame at `from`. After that, read nothing.** The frame at `from`
  can be later than the last one that played, by a source frame or more. The rest of the hold doesn't read, decode or
  tone-map again.
- `from` never goes back within a side, so a reader that only goes forward is enough. `from > to` is refused.
- `to` can be a few frames past the last one of the file, because containers round. Hold the last frame then.
- Layers are shown from `startSeconds` up to, and not including, `endSeconds`. `null` is the end of the video. One
  picture comes back in up to 45 layers: decode it once.

### Picture

SDR BT.709 in video range, tagged 1-1-1, H.264 High, 30 frames a second. No sound track, and no place, date or device
from the sources. An HDR source is tone-mapped on **every** frame, the first one of a hold and the one after it
included. A hold that is brighter than what plays before it is the known way to get this wrong.

**Blend as a screen does**: ordinary source-over on the gamma-encoded BT.709 values. A linear working space makes the
ghost and the mark come out lighter than they are on the phone, so turn it off where the platform has one.

**`maxBytes` is a hard ceiling.** The bitrate is `min(8_000_000, 0.92 * 8 * maxBytes / seconds)` bits a second. When the
encoder goes over the ceiling anyway, resolve with the real `bytes`: JS looks at the file before it opens Reels, and
the climber can still save it.

## iOS

`PairPlan.swift` has the sums, `PairReader.swift` finds the frame for a moment, `PairComposer.swift` draws and writes.

- **Two `AVAssetReader`s and one `AVAssetWriter`**, not an `AVAssetExportSession` with a video composition. An edit
  list with many holds is where a composition shows a stored first frame for a moment. With readers, a hold is not
  reading: the reader looks one frame ahead and moves on only when the time passes that one.
- The readers give BT.709 frames of at most 1920 on the long edge. That tone-maps HDR and keeps two 4K videos out
  of memory. The writer gets video range YCbCr straight from Core Image, so nothing converts colours after that.
- **A track that starts late** makes a reader hand out a black frame for the time before it. Those are dropped.
- **A reader that starts in the middle of a still** may begin with the frame after it. It is then opened again, from
  2 and 20 seconds earlier and at last from the start of the file.
- The drawing uses the context settings and the `LayerPainter` of a cut, so colours match one. An edge
  between two pixels covers the one it is in for the part that it takes.
- **iOS allows no GPU work in the background.** `CIContext.render(_:to:)` hides that, `startTask` and
  `waitUntilCompleted` throw. A background task gives the end of a render some time. Anything else fails with `ERR_CUT`.
- The writer works in a temporary folder and the finished file is moved to ours, because a stopped `AVAssetWriter`
  leaves files of its own beside the one it was asked for. What a killed app leaves there goes at the next start.
- `saveVideo`: `PHPhotoLibrary` with add-only permission. The image `save` in `InstagramShareModule` asks for it
  too. The permission text names cards, stickers and videos.

## Android

`PairComposer.kt`, 6 to 9 days, and up to twice that when the first way fails.

- **Start with a 2-day spike**: a Media3 `Composition` of two video sequences, a custom `VideoCompositorSettings` for
  place and opacity, holds as repeated frames, `HDR_MODE_TONE_MAP_HDR_TO_SDR_USING_OPEN_GL`, and the layers through
  the overlay that a cut uses. It passes when both sides show the right frame at every hold of the fixtures below, on
  a phone and on an emulator.
- **Otherwise an own pipeline**: two `MediaCodec` decoders to `SurfaceTexture`s, one GL pass, an encoder's surface and
  `MediaMuxer`. Decode one frame ahead for each side, and draw the current one again during a hold.
- Not every phone can run two decoders and an encoder. Fail with `ERR_CUT` rather than hang: a decoder that gives
  nothing for some seconds counts as failed (`StoppableDecoders` does this for a cut).
- `saveVideo`: `MediaStore`, as `MediaStoreGallery` does for other files. Only Android 9 and older ask for permission,
  and JS doesn't: ask in the module.

## Tests

**Fixtures are 2 seconds long and 360p.** A long hardware encode has taken a Mac down before. Make them with a frame
number in the picture: one turned by its container, one mirrored by it, one HDR, one without a constant frame rate, and
one whose video track starts 0.5 seconds late.

A test reads the finished file back, frame by frame:

1. Every frame in a hold is the same, and it is the frame at `from`, also when the play before it stopped a frame short
   of that.
2. The frame before and after each hold follows on, for both sides.
3. A frame's colours in a hold are the ones it had while playing, with the HDR fixture.
4. Crop, flip, clip, turn and opacity by the colour of single pixels, also when `frame` reaches outside the canvas.
5. A layer is there from its first frame and gone at its end, and 64 of them work.
6. Size, frame rate, length and bytes are what was asked. There is no sound track and no place in the file.
7. A cancel at the start and halfway leaves no file. So does a source that breaks off. A cancel after the promise
   resolved leaves the finished file where it is.
8. With the late track, a time before its first frame shows that frame, and later times show what a player shows there.
9. Half opacity over a known colour gives the average of the two encoded values, give or take 3 out of 255.

**Only on a real phone**: two 4K HDR videos (memory, heat, time), leaving the app halfway, the handover to Instagram,
a side that comes from iCloud, and a cheap Android phone. Compare one Split and one Ghost export with the screen, and
tune the mark and the words in JS afterwards.
