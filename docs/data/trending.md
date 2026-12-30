# Trending: rising climbs per board

Which climbs more people are climbing this week than their board would predict. The nightly `refresh-climb-trending` job works it out for every board (board type + layout) and stores the result in `board_climb_trending`. Nothing reads the table yet: Home's Trending list is #8256.

The popular sort ([climb-popularity.md](climb-popularity.md)) answers a different question. It ranks all-time ascents and barely changes: 17 of the 20 Kilter Original climbs with the most new ascents in one November week had been in the top 20 for five weeks running.

## What "rising" means

For one climb in one window:

- `c` is the number of climbers on it in the window.
- `e` is what the board predicts: the board's climbers in the window × the climb's share of the board's climbers in the period before (the baseline).
- It is rising when `c ≥ 3`, `c ≥ 2 × (e + 0.5)` and `c − e ≥ 2`. When `c` comes from our own logs, they must also fall on 2 or more days, so one crew's evening is not a trend.

A busy week lifts `e` for every climb, so it does not flag the whole board. A board nobody climbed in the baseline has no prediction, and nothing on it rises.

| `window_days` | Window | Baseline |
| --- | --- | --- |
| 7 | last 7 days | the 4 weeks before |
| 28 | last 28 days | the 8 weeks before |

The 28-day window is for boards too quiet for one week to say anything, MoonBoard mostly.

Left out: climbs set in the last 30 days (they belong to the New list), spray walls, and unlisted, draft, hidden and withdrawn climbs. "Set" is the day a climb was published, or created when it has no publish date. The check is `newClimbCondition` in `@boardsesh/db/queries`; the New list should use its opposite, so no climb is in both.

## Where the counts come from

Two counts, and the larger one wins (`source` says which). A climb is always compared with the prediction from the same source.

- **App count (`app`):** the rise in `board_climb_stats.ascensionist_count`, summed over angles. It includes climbers of the manufacturers' apps.
- **Our count (`boardsesh`):** distinct Boardsesh climbers who logged the climb, by `climbed_at`, sends and tries, whatever the log's origin. The setter's own logs and logs that are not public are left out. A log on a merged duplicate counts for the climb it was merged into. The window ends at the end of yesterday, UTC.

| Boards | Sources |
| --- | --- |
| Kilter, Tension, Decoy, Touchstone, Grasshopper, So iLL | both |
| MoonBoard, Woods, Quantum | our logs only |
| Spray walls | not computed |

MoonBoard's app count only moves when a capture is imported, which would look like months of climbing in one night.

## The tables

- **`board_climb_trending`**: one row per rising climb and window: `climbers`, `expected` (2 decimals), `source`, `sends`, `days`, `top_angle`, `computed_at`. A climb that stops rising loses its row. `days` counts days with one of our logs, so it is 0 when only the apps saw the climb. `computed_at` is when the row last changed.
- **`board_climb_ascent_days`**: the daily record of `ascensionist_count`, one row per climb, angle and day the count changed. `gained` is the change since the row before. The weekly `board_climb_stats_history` is too coarse for a 7-day window.
- **`board_climb_trending_runs`**: one row per board type. `computed_at` is the readiness marker. `stats_updated_through` is how far the job has read `board_climb_stats`.

They are side tables for the reason `board_climb_popularity` is one: a write to `board_climbs` bumps `sync_seq`, and every device pulls the climb again.

### Reading it

1. Read `board_climb_trending_runs.computed_at` for the board type. No row or NULL means "not built yet". A date with no trending rows means "nothing is rising".
2. Filter on `(board_type, layout_id, window_days)`, the start of the primary key.
3. Join `board_climbs` and check the climb is still public. One hidden today keeps its row until tonight. A deleted climb's rows go with it.
4. Order by `climbers - expected`, then `sends`, then the climb's quality.

`climbers` is a count. The tables hold no user ids, and no list built on them may name or rank a climber without its own privacy check.

## The job

Family `refresh-climb-trending`, 06:50 UTC every night on the batch worker ([background-workers.md](../backend/background-workers.md)). The body is `packages/db/src/jobs/refresh-climb-trending.ts`, the queries are in `packages/db/src/queries/climb-trending/`. For each board type:

1. **First run only:** fold the last 98 days of weekly `board_climb_stats_history` snapshots into `board_climb_ascent_days`, one transaction per snapshot. The board's `stats_updated_through` is set after the last one, so a run that is cut off starts the backfill again and the finished snapshots write nothing.
2. Fold the `board_climb_stats` rows updated since the last run (minus 1 hour, for transactions that commit late).
3. On Sundays, delete recorded days older than 98 days. The newest row of every key stays, because tomorrow's count is compared with it.
4. Compute both windows in SQL and write the difference with the stored rows, in one transaction with `computed_at`.

A second run on the same day writes nothing but the run marks. The app loads only the rising rows, a few hundred per board; everything else stays in Postgres.

### Cost

- **Sizing (26 Nov 2026, read replica, from #8254):** each query under 10 s with parallel workers off. About 22,000 stats rows changed in a day, and 477 Kilter Original climbs were rising over 7 days.
- **Estimated, not measured:** `board_climb_ascent_days` settles around 2.5 million rows and 390 MB, most of it the newest row of each climb and angle.
- **Not measured:** the job's own time in production. The goal is under a minute on a normal night. The first run is longer: it scans `board_climb_stats_history` once (no index on `created_at`) and folds about 14 snapshots per app board.

## Known limits

- **A count seen for the first time is not a rise.** A climb that reaches the catalogue late arrives with years of ascents. The price: a climb that sat at 0 ascents everywhere and then gets its first few in the apps shows up once our own logs say so, or on the next rise. A new angle of a known climb does count.
- **A correction can look like a rise.** When duplicates merge or a stats repair raises a count, the difference lands on that day.
- **A missed night** puts its ascents on the next run's day. The 7-day window can be off by that day, the 28-day one hardly.
- **App counts need the whole baseline on record.** Until `board_climb_ascent_days` reaches back that far (35 days for the short window, 84 for the long one), the board uses our logs alone. The backfill normally covers both.

## Runbook

- **Check a run:** the worker logs one `[trending]` line per board with the rising counts, rows written and seconds. In the database, `SELECT * FROM board_climb_trending_runs`; a `computed_at` older than a day means the job is failing.
- **Run it now:** `operator.ts enqueue refresh-climb-trending` on the batch host (see background-workers.md, "Operator runs").
- **Turn it off:** add `refresh-climb-trending` to `BATCH_FAMILIES_DISABLED`. The rows stay as they are, so a reader should treat an old `computed_at` as not built. After a pause, the first run records all missed ascents on one day; rebuild instead if the pause was longer than a few days.
- **Rebuild a board:** delete its rows from `board_climb_ascent_days` and `board_climb_trending_runs`, then run the job. The backfill reads the weekly history again.
- **Change the rule:** the thresholds and windows are constants in `rising.ts`. The next run rewrites the rows that differ. A longer baseline also needs older days than the 98 kept.
