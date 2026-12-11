# Per-board climbing level

The discovery foundations for [#8224](https://github.com/boardsesh/boardsesh/issues/8224)
live in `@boardsesh/board-level`. This implements the 7 December re-scope of
[#8231](https://github.com/boardsesh/boardsesh/issues/8231): board identity,
trusted crowd grades and a usual range. Session moment evaluation is outside
this package.

## Identity and evidence

A board is its type and layout: `boardKey({ boardType, layoutId })`.
Kilter Original and Homewall stay separate, as do Tension Mirror and Spray.
Sizes, hold sets, physical installations, mirror ticks and angles do not create
another level. Each tick still reads the crowd grade at the angle climbed.

`crowdGrade` accepts only `confirmed` and `provisional` model rows, using the
universal grade when present and the local grade otherwise. Personal logged
grades, setter-only tiers, unknown tiers and angle estimates are not evidence.
Numbers must be finite and within that board's grade catalogue. MoonBoard
benchmarks can fall back to their catalogue difficulty only at the climb's
recorded set angle, with a real positive benchmark marker. There is no
cross-board V-grade adjustment. Board-specific grade labels matter: MoonBoard
and the Aurora boards do not map every difficulty ID to the same V label.

The backend reader canonicalizes climb aliases before joining catalogue
layouts and grades. It uses successful ticks (`send` and `flash`) from the
authenticated owner's logbook, including imports and private ticks. Imports
use `climbed_at`, rather than the date they were imported. Future ticks do not
count. Mirrors inherit the canonical climb's grade, the existing model's
limitation.

## Usual range and fallback

`usualRange` looks back 90 elapsed days, groups trusted sends by UTC day, and
keeps the latest ten days with evidence. It requires at least three days and
ten trusted sends within those selected days. Each day's hardest grade is one
observation. The bounds are the nearest-rank 25th and 75th percentiles of those
observations, rounded to displayed difficulty IDs. Fractional model bounds
must not exclude every integer catalogue grade. Repeats count toward the sample
minimum; each day still contributes only one hardest grade.

`levelForBoard` chooses the usual range first. Without enough recent evidence,
it uses two V labels below the best trusted send on that board through one
above, clamped to its catalogue. The backend reads the all-time best as one
aggregate, so old sends can support this fallback without materializing the
whole logbook. The pure function also accepts a picked band as its final
fallback. No evidence and no picked band means no level.

The dropped moment catalogue's catch-up, jump and settling policies have no
defined role in the re-scoped usual range and are not applied to it.

## Backend rollout

`board-level-recommendations` gates the new level in both At your level and
the new-benchmarks shelf. It is a system server flag, evaluated for
`system:board-level-recommendations`, using the existing server flag service.
Use a plain 100% condition after phone QA. Local QA can set
`FEATURE_FLAG_OVERRIDES=board-level-recommendations`; setting
`board-level-recommendations=false` restores the existing calculation.
The resolver warms the flag before opening a guarded database transaction.
The new level changes the viewer's band; it does not change catalogue ranking
or candidate grade sources. Candidate counts remain cached by board setup
and resolved band; sent-climb subtraction remains live and private.

New-benchmark ranking resolves a separate level for each board type and layout,
reusing it across sizes and angles on that layout. It never filters out a new
benchmark solely because the viewer has no level.

`mySmartPlaylistCounts` accepts optional `boardUuid`, `sizeId` and `angle`
arguments matching the recommendation page's setup. With an explicit board,
both use the readable owned-or-followed board. An unknown, deleted or
inaccessible selected board yields no recommendation target. Existing clients
that omit the arguments retain the biggest-registered/inferred selection.
The shared `GET_MY_SMART_PLAYLIST_COUNTS` operation keeps its recorded document
unchanged. New clients opt into `GET_MY_SMART_PLAYLIST_COUNTS_FOR_BOARD` when
they can supply the selected board; existing mobile screenshot recordings
remain valid.

## Remaining work

[#8255](https://github.com/boardsesh/boardsesh/issues/8255) remains open for
persisting a per-board picked level and wiring mobile Home's selected board
into the count arguments. Today's device-local search defaults are shared
across boards, so they are not a valid server fallback. This tranche adds no
database migration and no public level/profile endpoint.

Trending snapshots and nightly computation (#8254), Trending/New lanes (#8256),
points and karma remain separate work items. The existing PostHog playback
counts measure climbs lit on a board, not climbers' logged sends, and must not
be substituted for the Trending inputs.
