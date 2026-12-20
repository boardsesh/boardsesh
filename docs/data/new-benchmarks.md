# New benchmarks

How Boardsesh knows when a climb became a benchmark, so new ones can be shown to
climbers. A benchmark here is a `board_climb_stats` row whose
`benchmark_difficulty` is a real number above zero (`realBenchmarkCondition`).
Kilter calls these "Verified" climbs; every other board calls them benchmarks
(`benchmarkTerm` in `packages/shared/board-config/src/board-capabilities.ts`).
How the Profile counts a climber's progress through these lists is in
[Benchmark completion](benchmark-completion.md).

**NaN is not a benchmark.** `board_climb_stats` and `board_climb_stats_history`
both hold `NaN` in `benchmark_difficulty`, and Postgres sorts NaN above every
number, so `benchmark_difficulty > 0` is true for it. Every read of current or
history marks goes through `realBenchmarkCondition`, which also requires
`<> 'NaN'`. A bare `> 0` counts thousands of ordinary climbs as marks.

## The ledger: `board_benchmark_marks`

`board_climb_stats` says whether a climb-angle is a benchmark today, never since
when, and at least eight code paths write `benchmark_difficulty` (the Aurora
shared sync, Kilter curated, four MoonBoard scripts, the unified Aurora import,
proposals). Hooking each writer would eventually miss one, so nothing does.
Instead one nightly diff compares the current benchmarks with a ledger table and
records what changed.

| Column            | Meaning                                                                                       |
| ----------------- | --------------------------------------------------------------------------------------------- |
| `board_type`      | The board, as in `board_climb_stats`.                                                         |
| `climb_uuid`      | The climb. No foreign key, like `kilter_aurora_benchmarks`: the record outlives the climb.    |
| `angle`           | The angle. Nullable for a future angle-less list; official marks always have one.             |
| `kind`            | `official` (v1, the board's own list), `community` or `classic` (reserved).                   |
| `first_marked_at` | When the mark was first seen. Set once and never moved.                                       |
| `cleared_at`      | Set while the climb is off the list; NULL while it is on it.                                  |
| `is_baseline`     | True for marks that were already there when the ledger started, that a guard stored as baseline, or that moved from a baseline mark. |

One row per (`board_type`, `climb_uuid`, `angle`, `kind`), unique with
`NULLS NOT DISTINCT`. A "new benchmark" is a row with `is_baseline = false` and
`cleared_at IS NULL`; `board_benchmark_marks_new_idx` serves exactly that read,
newest first, per board and list.

The batch worker login writes it (SELECT, INSERT, UPDATE in
`WORKER_ROLE_DATA_GRANTS.batch`). Rows are never deleted.

## The diff rules: `planBenchmarkMarkDiff`

`packages/db/src/queries/benchmark-marks/plan-diff.ts`, a pure function per
board and list:

- **First run** (the board has no ledger rows): every current mark is stored as
  baseline, so the existing 5,000 Kilter Verified climbs never count as new.
  Boards seeded from history are the exception; see the next section.
- **Later runs:** a mark not in the ledger is new, dated now. A ledger row whose
  mark is gone gets `cleared_at`. A cleared row whose mark comes back has
  `cleared_at` set back to NULL and keeps its `first_marked_at`, so a dropped and
  relisted climb is never announced twice.
- **Alias moves:** when a dedup pass merges a climb into another
  (`board_climb_aliases`), its benchmark moves with it: the canonical climb
  gains a mark and the alias source loses one. A new mark on a canonical climb
  whose alias source has a ledger row at the same angle (cleared or not, uuids
  compared case-insensitively) is a move, not a new benchmark. The new row
  takes the source row's `first_marked_at` and `is_baseline`; the source row is
  cleared as usual. Moves never count toward the guards below.

Three guards then store new marks as baseline instead of new, each logged as a
`benchmark breaker tripped` warning. They run in this order, each over the
marks the earlier ones left new:

1. **Churn:** only marks tied together by `board_climb_aliases` count. An add is
   alias-linked when its climb is the canonical of an alias whose source lost a
   mark this run (at another angle; at the same angle it is a move). A clear is
   alias-linked when its climb is such a source. A layout whose linked adds and
   linked clears in one later run are both above 20 and within 10% of each
   other stores the linked adds as baseline: a dedup pass that shuffled marks
   between merged climbs, not a release. Unlinked adds and clears never count,
   so a real batch that lands beside an unrelated clear-out stays new.
2. **Layout breaker:** new marks grouped by layout and by the UTC day they are
   dated. A group larger than max(200, 5% of the layout's current marks) is
   baseline.
3. **Board breaker:** the same limit over the whole board, per UTC day: when the
   new marks across all of a board's layouts are more than max(200, 5% of the
   board's current marks), that day's new marks on the board are baseline. It
   catches churn spread thin over many layouts, each under its own limit.

The breakers exist for churn that is not a real release: a Kilter alias merge, a
MoonBoard re-import.

**MoonBoard marks are dated when our importer first sees them, not when Moon
published them.** A catalog importer that has not run for a while therefore
lands everything it missed as one batch. The 2026-12-02 batch (157 marks, at
most 58 on one layout, including all 57 MoonBoard 2016 @25° benchmarks, on a
board of about 3,070 marks) was confirmed as real on 2026-12-02 and comes out
as new, dated 2026-12-02. It passes every guard, also beside a clear-out of the
same size; a planner test pins that shape.

Running the diff again on the ledger it produced plans nothing.

## The nightly job: `refreshBenchmarkMarks`

`packages/db/src/jobs/benchmark-marks.ts`, the last step of the nightly
`refresh-recommendations` batch family (after the weekly history catch-up, so a
seeded first run sees this week's MoonBoard snapshot).

- **Boards:** every board type with a real benchmark today or an uncleared
  ledger row, minus `spray` (a spray wall has no official list). Production has
  marks on Kilter, Tension, MoonBoard, Decoy, Grasshopper and So iLL. A new
  board type joins on its own, with a baseline first run.
- **Current marks:** `board_climb_stats` filtered by `realBenchmarkCondition`,
  read through `board_climb_stats_real_benchmark_idx`, LEFT joined to
  `board_climbs` for the layout. A stats row whose climb has not arrived yet is
  still a mark, so it joins the baseline instead of turning up as new later.
- **Ledger and aliases:** the ledger read LEFT joins `board_climbs` for each
  row's layout, so the churn guard can count clears per layout. On a later run
  the climbs that gained a mark are looked up in `board_climb_aliases` by
  `canonical_uuid` (`board_climb_aliases_canonical_idx`, 500 a statement); a
  night with no new marks reads no aliases.
- **One transaction per board.** The ledger read, the alias read, the plan and
  the batched writes (500 rows a statement) run in one `transact` call. A run cut off half
  way through a first run leaves no partial baseline that would make the rest
  of the board look new the next night.
- **Log lines:** one per board (`current, new, moved, baseline, cleared,
  relisted`), plus a `benchmark breaker tripped` warning per guard that fired,
  naming the guard.

### Seeding Tension and MoonBoard from history

Kilter stays a plain baseline: its Verified list took over the column around
2026-11-09, so history would date all 5,000 marks as new. Tension and MoonBoard
(`HISTORY_SEEDED_BENCHMARK_BOARDS`) have history worth reading, so their first
run dates each current mark from `board_climb_stats_history`
(`benchmarkSeedsFromHistory`):

| The mark's earliest real-benchmark history row      | Stored as                                     |
| --------------------------------------------------- | --------------------------------------------- |
| In the board's first snapshot (within one day of it) | baseline, dated at that snapshot              |
| In a later snapshot                                  | new, dated at that snapshot                   |
| None: the mark is in no snapshot yet                 | new, dated at the run                         |
| No history rows at all for the board's marks         | the whole board is a plain baseline           |

The third row is Tension's release in the week of 2026-11-30: 9 marks on TB2
Spray (layout 11) after the 2026-11-25 snapshot. The first run must list them
as new; that is the launch acceptance check. MoonBoard history starts in July
2026 (2,888 marks in its first snapshot, all baseline), then +44 in September
and +157 in the week of 2026-11-30, which are dated.

"Real" again means `realBenchmarkCondition`: a mark whose history rows are all
NaN has no real row. The board's first snapshot is the earliest history row of
any currently marked climb. Benchmarks are old, popular climbs, so in practice
that is the board's first snapshot, and the read stays on the marked
climb-angles: it matches 500 marked (climb, angle) pairs at a time on both
columns through `board_climb_stats_history_lookup_idx` (board_type, climb_uuid,
angle), once, on the board's first run. It never reads a marked climb's other
angles or the board's whole history. Later runs do not read history at all.

## The generated playlists

Right after the diff, `refresh-recommendations` builds one public playlist per
board, layout and angle from the new marks (`is_baseline = false`,
`cleared_at IS NULL`) on listed, published, unhidden climbs, the same climb
rules as the cohort playlists. `planNewBenchmarkPlaylistWrites`
(`packages/db/src/jobs/new-benchmark-playlists.ts`, rules in
`planNewBenchmarkPlaylists`) reads and plans; the job writes.

They are Boardsesh-made lists exactly like the cohort lists
(docs/data/cohort-playlists.md): the same key shape, writer, owner and credit,
so Discover, search, Save ("Saved by N") and the share text treat them the
same way.

| Rule      | Value |
| --------- | ----- |
| Key       | `playlists.generated_recommendation = {board}:{layout}:0:{angle}:new-benchmarks`, the cohort shape (`board:layout:size:angle:kind`) with size `0` (`GENERATED_KEY_EVERY_SIZE`), because the list is for every size of the layout. The kind is `new-benchmarks` (`NEW_BENCHMARKS_KIND`), so `generatedKind` reads it and Discover's `generatedKind` filter takes it. The angle is in the key because `playlist_climbs` is unique per (playlist, climb). |
| Name      | `New Verified climbs · Kilter Board Original @ 40°` on Kilter, `New benchmarks · Tension Board 2 Spray @ 40°` elsewhere (`benchmarkTerm`; it names the list, never the maker's endorsement). The board part is the cohort lists' (`generatedPlaylistBoardLabel`). |
| Owner     | The recommendations system user (`RECOMMENDATIONS_USER_ID`, public name "Boardsesh"), like the cohort playlists, so the creator reads Boardsesh. |
| Layout    | `layout_id` is set, so Discover's layout rule places it on its own layout and the width capsule widens it like any list. |
| Contents  | The 100 newest marks by `first_marked_at`, newest first, ties by climb uuid. No time cutoff, so a playlist never empties on its own. |
| Published | Once the layout and angle has 5 new marks. After that it keeps being refreshed while it has any. |
| Unchanged | Same name, still public, same climbs in the same order: nothing is written, so no nightly sync tombstones. |
| Emptied   | Every mark cleared: the playlist is unpublished (`is_public = false`), never deleted. It is republished when marks come back. |
| Spray     | Never: a spray wall has no official benchmarks. |

Each write goes through the cohort lists' writer (`writeGeneratedPlaylist` in
`refresh-recommendations.ts`): upsert by key, owned by the system user, swap
the climbs in one transaction, recompute the grade band in a savepoint.

The list is stored for the whole layout, not per size or hold set. Opening it
trims it to the viewer's board: `playlistClimbs` applies
`playlistBoardScopeConditions` (size via `compatible_size_ids`, sets via
`required_set_ids`) like every other playlist. Discover's per-board filter for
generated playlists (`generatedPlaylistsForBoardCondition`, with a size and an
angle) matches the board's cohort keys and its `{board}:{layout}:0:{angle}:new-benchmarks`
key, so the two kinds sit side by side.

Discover sizes the card to the viewer's board too. With
`generatedRecommendation: true`, a board, a layout and a `sizeId` (with or
without an angle), `newBenchmarksClimbFitsBoardCondition` counts a
new-benchmarks list's climb only when it fits the size (the same
`playlistBoardScopeConditions` rule), so the card's climb count and the
`minClimbs` / `maxClimbs` band read the trimmed list, and a card with no climb
that fits the size is not shown: a 12x12-only climb never counts for an 8x10
board. Discover's input carries no hold sets, so sets still trim only when the
playlist is opened, and the grade band stays the whole layout's.

### On Discover

The mobile Discover hub gives them their own shelf, "New Verified climbs" on
Kilter and "New benchmarks" elsewhere (`newBenchmarks` in Settings › Discover,
on by default after "More from Boardsesh"; rules in
`packages/mobile/src/lib/discover/discover-new-benchmarks.ts`). It asks
`discoverPlaylists` for `generatedKind: 'new-benchmarks'`, newest first, on the
width capsule's scope: the layout by default, then the brand ("New Verified
climbs on Kilter"), then every board. At the default width it also sends the
board's size, so each card counts only the climbs that fit and a list with none
is not shown. A spray wall never asks.

The shelf asks for 50 lists at a time, enough for every angle of a brand's
layouts. The list for the climber's own board type and layout at their board's
angle leads the shelf,
and See all opens it in Discover's stack, the way every other Boardsesh list on
the hub opens (the pick and the "More from Boardsesh" cards open their
playlist). Home's See all route is personal (every board the climber owns or
follows, sent climbs left out) and lives in the Home stack, so Discover does not
use it.

"More from Boardsesh" asks with `excludeGeneratedKinds: ['new-benchmarks']`, so
a list shows once. An app from before the shelf sends no exclusion and shows
them among the other Boardsesh lists.

## The Home shelf query: `newBenchmarksForMe`

`newBenchmarksForMe(boardUuid: ID, perBoard: Int = 12): [NewBenchmarkShelf!]!`
(`packages/backend/src/graphql/resolvers/playlists/queries/new-benchmarks.ts`)
answers the Home shelf. Anonymous callers get `[]`.

- **Boards:** the ones the caller owns plus the ones they follow and can still
  open (`myBoardsMembershipCondition`, the `myBoards` rule), not deleted, never
  a spray wall. With `boardUuid`, only that board, and only if it is one of
  those. Most recently used first. A board the climber neither owns nor
  follows, such as a gym wall Home is showing in gym mode before they follow
  it, returns `[]`, and the shelf hides. So does a followed board whose owner
  removed them or made it Only me: the follow row stays, the access does not.
- **One shelf per fit.** `fitKey` in `@boardsesh/new-benchmarks`: boards with
  the same type, layout, size, hold sets (any order) and angle mode share one
  shelf. Every adjustable board has the same angle mode; a fixed board's mode is
  its angle. The first board of a fit leads it: its angle orders the climbs and
  names the playlist.
- **Candidates:** official marks that are not baseline, not cleared, and dated
  in the last 30 days, on listed, published, unhidden climbs of the board's
  layout that fit its size and sets (`playlistBoardScopeConditions`, the rule a
  playlist uses when you open it). A fixed-angle board only gets marks at its
  own angle.
- **Cache:** the candidates of a fit are the same for every climber, so they are
  cached in Redis under `new-benchmarks:v2:{generation}:{fitKey}` for up to 6
  hours. The generation is the newest `updated_at` in `board_benchmark_marks`
  for that board type. The nightly diff stamps `updated_at` on every insert
  (the column default), clear and relist, and never deletes a row, so any change
  to a board's marks moves its fits to a new key and reaches Home on the next
  request, whenever the run finishes. Each backend process reads the
  generations of every board in one grouped statement and reuses them for 60
  seconds; the table is a few tens of thousands of rows, so that pass needs no
  index. A cached list was cut at 30 days when it was read, and ages out
  per request.
- **Live on every request:** whether each candidate climb is still listed,
  published and not hidden, read by primary key on `board_climbs` before
  anything is counted. A climb a moderator hides or a setter unlists leaves the
  shelf on the next request, even while its fit's list is cached.
- **Per climber, live:** climbs they sent (flash or send) at that angle drop
  off. At Your Level excludes every climb the climber has logged at any angle.
  The remaining new benchmarks are ordered by
  `rankNewBenchmarks`: top V −1 to +1 first, then the rest of the "At your
  level" band (top V −3 to +1, `resolveUserMaxVGrade`), then climbs outside it,
  nearest first. Inside each group the board's own angle first, then newest,
  then most ascents. With no graded sends: own angle, newest, most ascents. The
  grade orders the shelf and never removes a climb from it.
- **Fields:** `totalNew` counts every unsent, visible candidate before the
  `perBoard` cap (1 to 50), `inGradeCount` the ones inside the band.
  `benchmarkTerm` is `verified` on Kilter, `benchmark` elsewhere. Climbs are
  hydrated at the angle they were marked at, in one call (a climb marked at two
  angles on one shelf takes a second call for its second angle).

The app's See all screen asks again with `perBoard: 50`, so it lists the climbs
the Home shelf counts (up to 50 a shelf; the header still says the full
count). It does not open the generated playlist: that list holds
the 100 newest marks of a whole layout and angle with no 30-day cut, so its
count would not match the shelf's.

## Production rollout

Migration `0367_new_benchmark_marks` also adds
`board_climb_stats_real_benchmark_idx`, a partial index over the real benchmarks
only, a few thousand rows per board. The nightly diff reads every board's
marks through it instead of scanning `board_climb_stats`.

`board_climb_stats` is large and write-hot, and the migrator runs in a
transaction, so a plain `CREATE INDEX` there would block every stats write for
the whole build. Follow "Indexes on a large, write-hot table" in
[db-migrations.md](../operations/db-migrations.md): build it by hand first, before
the migration deploys.

1. Connect to the production primary as the migration owner. Do not use the
   read-only replica: a standby cannot build an index.
2. Build it without blocking writes. It takes two table scans; leave the session
   open until it returns.

   ```sql
   SET statement_timeout = 0;
   CREATE INDEX CONCURRENTLY IF NOT EXISTS "board_climb_stats_real_benchmark_idx"
     ON "board_climb_stats" USING btree ("board_type", "climb_uuid", "angle")
     WHERE "board_climb_stats"."benchmark_difficulty" IS NOT NULL
       AND "board_climb_stats"."benchmark_difficulty" > 0
       AND "board_climb_stats"."benchmark_difficulty" <> 'NaN'::double precision;
   ```

3. Check it is valid. This must return no row for it:

   ```sql
   SELECT indexrelid::regclass FROM pg_index WHERE NOT indisvalid;
   ```

   A failed concurrent build leaves an `INVALID` index. Drop it with
   `DROP INDEX CONCURRENTLY "board_climb_stats_real_benchmark_idx";` and repeat
   step 2.

4. Tick "Built board_climb_stats_real_benchmark_idx CONCURRENTLY on
   production" in the PR, then merge.

The migration only builds the index when `to_regclass` finds no index by that
name. A bare `CREATE INDEX IF NOT EXISTS` would not be enough: it takes its
`SHARE` lock on `board_climb_stats` before it looks the name up, so even the
no-op would wait behind a long stats write and then hold every later stats write
until the migration commits. When the index is missing, the migration sets
`lock_timeout = '5s'` first, so a deploy that skipped step 2 fails in 5 seconds
instead of queueing stats writes behind it. Recover by running step 2 and
redeploying. On fresh dev, test and CI databases the check finds nothing and
the index builds in the migration.

The name, columns and predicate must match the migration exactly. With a
different name the migration builds a second copy under a write lock.
