# Trending: rising climbs per board

Which climbs more people are climbing this week than their board would predict. The nightly `refresh-climb-trending` job works it out for every board (board type + layout) and stores the result in `board_climb_trending`. [The lists](#the-lists) read it: "This week on your {board}" on Home and the Trending playlist.

**The job ships switched off.** Its schedule needs `CLIMB_TRENDING_SCHEDULE=on` on the backend. See [First run](#first-run).

The popular sort ([climb-popularity.md](climb-popularity.md)) answers a different question. It ranks all-time ascents and barely changes: 17 of the 20 Kilter Original climbs with the most new ascents in one November week had been in the top 20 for five weeks running.

## What "rising" means

For one climb in one window:

- `c` is the count on it in the window: climbers from our logs, or ascents from the app counts.
- `e` is what the board predicts: the board's count in the window × the climb's share of the board's count in the period before (the baseline).
- It is rising when `c ≥ 3`, `c ≥ 2 × (e + 0.5)` and `c − e ≥ 2`. Over 28 days on a board that uses app counts, `c ≥ 5`.

A busy week lifts `e` for every climb, so it does not flag the whole board. A board nobody climbed in the baseline has no prediction, and nothing on it rises.

| `window_days` | Window | Baseline |
| --- | --- | --- |
| 7 | last 7 days | the 4 weeks before |
| 28 | last 28 days | the 8 weeks before |

The 28-day window is for boards too quiet for one week to say anything, MoonBoard mostly.

**Why 5.** It keeps Tension away from [the breaker](#the-breaker). With 3, its layout 11 sits at the limit by chance: about 70% of that list comes back when the ascents are shuffled at random. Rising climbs over 28 days in the run of 1 January 2027:

| Board, layout | Minimum 3 | Minimum 5 | Breaker limit |
| --- | --- | --- | --- |
| Tension 9 | 85 | 42 | 200 |
| Tension 10 | 310 | 176 | 339 |
| Tension 11 | 316 | 170 | 316 |
| Decoy 2 | 28 | 11 | 200 |

It does not make the lists better. On Kilter and Decoy the shuffle test finds the shorter list just as random: on Decoy chance alone gives 14 to 20 climbs where the list has 28, and 5 to 12 where it has 11.

The 5 holds for every climb on such a board, also one judged on our logs. Which boards those are follows from the data ([which boards use app counts](#which-boards-use-app-counts)), window by window. Kilter was not one in that run: its manufacturer sync was last on 24 December, past the 3-day limit, so it used our logs and kept 3. If that sync resumes and its record has no hole, Kilter gets 5 too; on that day's rows layout 1 would go from 149 to 53 and layout 8 from 28 to 9. MoonBoard, Woods, Quantum and every other board on our logs keep 3, and so does the 7-day window everywhere.

**Young climbs.** A climb set during the baseline had less time to collect its share, so `e` is scaled by baseline days ÷ days the climb existed in the baseline. Without that, a climb set 35 days ago and climbed at a steady rate looks like it is rising over 28 days. With fewer than 14 such days there is nothing to compare with, and the climb cannot rise in that window.

**Left out:** climbs set in the last 30 days (they belong to [the New list](#the-lists)), spray walls, and unlisted, draft, hidden and withdrawn climbs. "Set" is the day a climb was published, or created when it has no publish date. The check is `newClimbCondition` in `@boardsesh/db/queries`; the New list uses its opposite, so no climb is in both.

## Where the counts come from

Two counts, and the larger one wins (`source` says which). A climb is always compared with the prediction from the same source.

- **Our count (`boardsesh`):** distinct Boardsesh climbers who logged the climb, by `climbed_at`, sends and tries, whatever the log's origin. The setter's own logs and logs that are not public are left out. A log on a merged duplicate counts for the climb it was merged into. The window ends at the end of yesterday, UTC. The logs must be spread over 18 hours or more, so one crew's evening is not a trend. Hours, not dates: an evening in California runs across midnight UTC.
- **App count (`app`):** the rise in `board_climb_stats.ascensionist_count`, summed over angles. It includes climbers of the manufacturers' apps. **The number is ascents, not climbers**, and must not be shown as "12 climbers".

The app count is public and anonymous. It may include the setter, a climber with a private profile, one climber at several angles, and a send logged here and pushed to the app, which counts twice for a while. So one person must never be able to create a rise:

- a tie goes to our logs;
- one angle alone must gain 3 or more;
- a gain under 10 must come from two or more recorded days.

An app count that misses one of the last two is ignored, and the climb is judged on our logs.

### Which boards use app counts

Read from the data every night, not from a list. Kilter, Tension, Decoy, Touchstone, Grasshopper and So iLL are candidates. A candidate counts as synced when the manufacturer's sync changed one of its counts in the last 3 days (`upstream_synced_at`). Touchstone has no linked account, so nothing syncs it and it uses our logs until that changes.

MoonBoard, Woods and Quantum always use our logs. MoonBoard's app count only moves when a capture is imported, which would look like months of climbing in one night. Spray walls are not computed.

A synced board's app counts are used for a window only when the record has no hole over 9 days between the start of its baseline and today. Otherwise the board uses our logs for that window, and the job logs a warning. While a sync is stopped nothing is recorded, so the ascents that arrive together when it returns sit behind such a hole.

## The tables

- **`board_climb_trending`**: one row per rising climb and window: `climbers`, `expected` (2 decimals), `source`, `sends`, `days`, `top_angle`, `computed_at`. A climb that stops rising loses its row. `days` counts days with one of our logs, so it is 0 when only the apps saw the climb. `computed_at` is the run that stored the row, changed or not, so all rows of a layout and window have the same one.
- **`board_climb_ascent_days`**: the daily record of `ascensionist_count`, one row per climb, angle and day the count changed. The weekly `board_climb_stats_history` is too coarse for a 7-day window.
- **`board_climb_trending_runs`**: one row per board type. `computed_at` is the last finished run, also when [the breaker](#the-breaker) held something back, `daily_since` the first day of the unbroken nightly record, `stats_updated_through` how far the job has read `board_climb_stats`.

They are side tables for the reason `board_climb_popularity` is one: a write to `board_climbs` bumps `sync_seq`, and every device pulls the climb again. Clearing a board for an Aurora re-import (`clear-aurora-board.ts`) empties all three for that board.

### What counts as gained

`gained` is how far a count went past the highest one on record. It is 0 when the change was not climbing:

- **First sight of a climb.** One that reaches the catalogue late arrives with years of ascents. A new angle of a known climb does count.
- **A dip that recovers.** Only ascents past the old high count.
- **A merge.** Another climb was merged into it (`board_climb_aliases.first_seen_at`) since its last row, or in the 7 days before.
- **A jump.** One angle gained more than 50 ascents, or more than 25% of its count when that is higher, for each day since the board was last recorded.

### Reading it

1. Join `board_climb_trending_runs` on `board_type` and use the shared conditions from `@boardsesh/db/queries`. Do not write your own.
   - `trendingBoardReadyCondition()`: the job finished for the board type in the last 48 hours. False means "not ready", not "nothing is rising". True with no rows means nothing is rising, or that the breaker has held that layout and window back since its first run.
   - `trendingRowReadyCondition()`: the same, the row itself was stored in the last 48 hours, and an `app` row has 7 nightly runs behind it. Every read of rows needs this one: a layout and window the breaker holds back goes stale while the rest of the board stays. Until the 7 runs are there a board only has the weekly history, and a "7-day" gain can hold up to two weeks.
2. Filter on `(board_type, layout_id, window_days)`, the start of the primary key.
3. Join `board_climbs` and check the climb is still public. One hidden today keeps its row until the next run. A deleted climb's rows go with it.
4. Order by `climbers - expected`, then `sends`, then the climb's quality.

**The New list reads `board_climb_stats`, never `board_climb_ascent_days`.** A climb's first row there gained nothing by design, so a climb's first ascents are missing.

The tables hold no user ids. No list built on them may name or rank a climber without its own privacy check.

## The lists

Trending and New for one board and one climber, with the reason each climb is there. `weekOnBoard` answers both in one request for Home. `smartPlaylist` has them whole: `RECOMMENDED_TRENDING`, and `RECOMMENDED_FRESH` for New. Code: `packages/backend/src/services/week-on-board/`. The shared operations are `GET_WEEK_ON_BOARD` and `GET_WEEK_ON_BOARD_PLAYLIST`.

| | Trending | New |
| --- | --- | --- |
| Climbs | Rising, set more than 30 days ago | Set in the last 30 days, with 3 ascents, or fewer when they follow the setter |
| Source | `board_climb_trending`, through `trendingRowReadyCondition()` | `board_climb_stats` |
| Order | Most above what the board predicts, then sends, then quality | Most ascents |
| Grades | Their level and one V grade up, plus at most 2 climbs at their best grade | Their level |

Both hold only public climbs that fit the board's size and hold sets, are not hidden, and that the climber has not sent at any angle. A climb they tried stays, as their project. One whose hold sets are unknown is left out, except on a MoonBoard, where imports don't have them. A MoonBoard problem has to be set at the angle they climb at, or have none. The board can be any catalogue board they own, or follow and can open. A spray wall has no lists.

**The level** is [the one for this board](board-level.md), read once per request, and only when the request names the board. The grade compared with it is the crowd grade at the angle the climb is climbed at most, else the catalogue's. `gradeSource` says which: `CROWD`, `CATALOGUE`, or `SETTER` when nobody has an ascent there yet, because until then the catalogue's grade is the setter's.

**The steps.** The first with at least 3 climbs is used, and `step` says which:

| `step` | Trending | New |
| --- | --- | --- |
| `WEEK_AT_LEVEL` | 7 days, at their level | |
| `MONTH_AT_LEVEL` | 28 days, at their level | 30 days, at their level |
| `MONTH_ALL_GRADES` | 28 days, every grade | 30 days, every grade |

A climber without a level starts at the last one, and so does a playlist request that names no board, as installed apps send it. With fewer than 3 climbs there too, `step` is null and the list is empty. A board that is not ready gives the same empty list, not an error.

**The reasons.**

- `countKind` is `CLIMBERS` when the count is from our logs and `ASCENTS` when it is from the apps. Write "12 climbers" or "12 ascents" from it, never one for the other. New always counts ascents.
- `tag` is one of `YOUR_PROJECT`, `IN_YOUR_RANGE`, `A_STEP_UP` and `AT_YOUR_BEST`, in that order. Null without a level, unless it is a project.
- `followedClimbers` names up to 3 climbers they follow who logged the climb, `followedClimberCount` counts all of them. Both only from logs the climber may read, so "Only me" logs and blocked climbers are in neither. `isSetterFollowed` is false when a block stands between them; the climb stays.

**Caching.** Trending isn't cached: it is one read of a small table. For New, the climbs every climber gets on a board, at every grade, sit in Redis for an hour (`newClimbsCacheKey`: day, board, size, sets). The climber isn't in the key and nothing about them is in the value. What they logged and which setters they follow is read on every request and put together with it in the backend, for Home, the playlist and the card count alike. Every climb on a page is checked again first, so one hidden or unlisted since is never shown. When an import took more than 3,500 climbs off ahead of the page, the page is short instead.

**The totals are real, the pages are not endless.** `totalCount` has every climb on the list, but a playlist stops at offset 500 (`MAX_RECOMMENDATION_OFFSET`), and `hasMore` is false there. On New, a climb hidden in the last hour can still be counted when it is further down than the page.

**Limits.** Both need a signed-in caller, and a playlist opens only for the climber it was made for. `mySmartPlaylistCounts` counts New as `RECOMMENDED_FRESH`, on every catalogue board, but leaves out `RECOMMENDED_TRENDING`, a value installed apps can't read. The generated "Fresh" playlists are another list, with a year of climbs ([cohort-playlists.md](cohort-playlists.md)). Raising New by the setter's karma waits for #8422.

**Cost.** Not measured on production data; the statements to run are in #9641. On a test Postgres with 150,000 made-up Kilter climbs and 5,000 sends by the climber: 13 ms for Trending, 16 ms for the shared half of New, about 11 ms for the climber's half. New finds its climbs through the `(board_type, updated_at)` index on `board_climbs`, so it reads more after a job touches many climbs of a board. No index was added.

## The job

Family `refresh-climb-trending`, 06:50 UTC on the batch worker once it is switched on ([background-workers.md](../backend/background-workers.md)). The body is `packages/db/src/jobs/refresh-climb-trending.ts`, with the recording of app counts in `climb-trending-ascents.ts` next to it. The queries are in `packages/db/src/queries/climb-trending/`.

1. For each synced board without a `stats_updated_through`: list the weekly `board_climb_stats_history` snapshots of the last 98 days and fold them into `board_climb_ascent_days`, oldest first. The start is found by halving the id range, not by scanning the table.
2. For each synced board: fold the `board_climb_stats` rows updated since the last run (minus 1 hour, for transactions that commit late). The last batch sets `stats_updated_through`.
3. On Sundays, delete recorded days older than 98 days. The newest row of every key stays, because tomorrow's count is compared with it.
4. Compute each window for all boards in one read.
5. For each board type, replace the stored rows in one transaction with the run mark, except where the breaker tripped. The largest board, Tension, had 834 rows on 1 January 2027.

**Write batches are small.** No heartbeat lands while a write batch is open ([background-workers.md](../backend/background-workers.md)), so a batch covers at most 25,000 history ids, 2,000 stats rows of a first run or 50,000 deletes, and a statement in one is cancelled after 200 s. A finished batch stays. An unfinished backfill goes on at the newest day on record: the days before it are complete, and folding that day again writes only what is missing.

**A night's own counts are one batch per board,** committed with `stats_updated_through` (about 22,000 rows). Do not split it: a day on record counts as a finished one, so half a day left by a failed night would give the climbs it missed one day's allowance for two days of ascents. The first run may split its day because the backfill removes an unfinished one.

**Reads are limited too.** Each has 300 s, and the job stops waiting when the attempt is lost. The worker runs one batch job at a time and its heartbeat lands during a read, so without the limit a hung read would hold up the 07:15 snapshot export until the 1 hour lease ends.

A second run on the same day records no counts and stores the same rows again. The job loads only the rising rows; everything else stays in Postgres.

### The breaker

When more than max(200, 5% of the climbs climbed in the window) rise on one layout in one window, the job does not trust that list. It keeps the previous rows of **that layout and window**, with their old `computed_at`, and stores every other layout and window of the board type as usual. The run mark moves on too, because the job did finish.

A list that keeps tripping goes stale by itself: after 48 hours `trendingRowReadyCondition()` hides its rows and the rest of the board stays. One that tripped on its first run has no rows. It comes back on the first run it passes.

The log names each one and says what was stored:

`[trending] tension: breaker tripped, keeping the previous rows of layout 11, 28 days: 317 rising, limit 315. Stored … rows on its other layouts and windows`

Until January 2027 one trip held back the whole board type (#9730). On Tension's first run, 317 climbs rose on layout 11 over 28 days against a limit of 315, and the board got 0 rows. The second run (06:50 UTC, 1 January) had 316 against 316, passed, and stored 834 rows.

The same limits guard [new-benchmarks.md](new-benchmarks.md), with its own scope.

### Cost

- **Sizing (26 Nov 2026, read replica, from #8254):** each query under 10 s with parallel workers off. About 22,000 stats rows changed in a day, and 477 Kilter Original climbs were rising over 7 days by the plain rule, before the guards above.
- **Estimated, not measured:** `board_climb_ascent_days` settles around 2.5 million rows and 390 MB plus its `(board_type, day)` index.
- **Measured on a laptop (PostgreSQL 15, 31 Dec 2026):** 7 million made-up history rows (14 snapshots, 400,000 Kilter and 100,000 Tension counts each) and 500,000 stats rows. The first run took 39 s in 532 write batches, the slowest 0.26 s, both windows 5 s together.
- **Not measured:** the job's own time in production, on a normal night and for the backfill. The measurements still owed are in #9641.

### Queries on tables without statistics

On its first run `board_climb_ascent_days` has no planner statistics, and the worker's login may not run `ANALYZE`. Two queries got a plan there whose time grows with the square of the rows. On 31 December 2026 all three attempts of the first production run expired without writing a row. The first of these queries is the likely cause: it was the attempts' first write, and it reproduces on made-up data of that size.

- `foldAscentCounts` looked each count up through the `(board_type, day)` index, reading the whole board every time. `day + 0` in its lookups keeps that index out.
- `findRisingClimbs` joined two reads of the record in a nested loop. It now takes the days from the first read.

Check a change to either on a freshly truncated table, not only on a full one.

## Known limits

- A climb at 0 ascents everywhere that then gets its first few in the apps shows up once our own logs say so, or on the next rise.
- After a real correction downward, a climb gains nothing until it passes its old high, or until that high is over 98 days old.
- A gain thrown away as a merge or a jump is also missing from the baseline later, which makes the climb a little easier to rise for the weeks after.
- A climb that reaches our catalogue long after it was set counts as having existed all along, so its scaled expectation is too low for the first weeks.
- One missed night puts its ascents on the next run's day.
- An evening across the 06:50 UTC run can land on two recorded days. For an app gain under 10 that is enough to pass the two-day rule.

## Runbook

### First run

1. Do the measurements in #9641.
2. Deploy the worker, then the backend. The migrator needs `batch=<login>` in `MIGRATION_WORKER_ROLES`, as for every batch family.
3. At a quiet hour, start it by hand on the batch host: `operator.ts enqueue refresh-climb-trending` (background-workers.md, "Operator runs"). It does the backfill.
4. Watch the `[trending]` lines in the worker log. The first comes within a minute, then one per batch:
   - `backfill of kilter, tension: looking for weekly snapshots since …`
   - `reading the weekly history, part 3 of 28`
   - `kilter snapshot 2026-10-05 (2 of 14), part 10 of 16: 2520 rows in 0.1s`
   - `kilter counts of 2026-12-31, part 1 of 201: 350 rows in 0.1s`
   - seconds per window, then rising counts and warnings per board.

   Expect several hundred batches. How long they take in production is not known yet: multiply the seconds on the first lines. A batch over 60 s, or no new line for 10 minutes, is a problem.
5. Set `CLIMB_TRENDING_SCHEDULE=on` on the backend and redeploy it. App rows are ready after 7 nightly runs.

**When it stops halfway,** nothing is lost. An attempt has 1 hour and pg-boss tries 3 times; each attempt logs `going on with the backfill at <day>`. If the run ends as `failed`, enqueue it again and it goes on from there. Do not empty the tables first.

`[trending] stopped: …` gives the reason when the job itself failed. `SQLSTATE 42501` is a missing grant: run the migrator with `batch=<login>` in `MIGRATION_WORKER_ROLES`. `57014` is a statement over its limit (200 s for a write, 300 s for a read). A missing grant fails in seconds with `ATTEMPT_FAILED`. `ATTEMPT_EXPIRED` is something else: a write batch longer than the 300 s heartbeat, a dead worker, or the hour used up.

### After that

- **Check a run:** `SELECT * FROM board_climb_trending_runs`. A `computed_at` older than a day means the job is failing. Then look for lists the breaker holds back: `SELECT board_type, layout_id, window_days, max(computed_at), count(*) FROM board_climb_trending GROUP BY 1, 2, 3`. One older than its board's run mark is held back. One that never passed has no rows; the log names it.
- **Turn it off:** set `CLIMB_TRENDING_SCHEDULE=off` on the backend, then redeploy. `BATCH_FAMILIES_DISABLED` works too, and is also read by the backend at boot, never by the worker. Readers stop showing the lists after 48 hours.
- **Turn it on again:** nothing to clean up. The hole keeps app counts out of the windows until it is behind them; to skip the wait, rebuild.
- **Rebuild a board:** delete its rows from `board_climb_ascent_days` and `board_climb_trending_runs`, then run the job. Delete from both: with only the run mark gone, the job takes the board for a half-finished backfill. The backfill reads the weekly history again.
- **The breaker keeps tripping:** only the layout and window in the log line is affected. Look at the climbs that gained most in `board_climb_ascent_days` for that day. A merge or a repair without aliases is the usual cause. Set `gained` to 0 on those rows, then run the job.
- **Change the rule:** the thresholds and windows are constants in `rising.ts`, the guards on gains in `ascent-days.ts`. The next run stores the new rows. A longer baseline also needs older days than the 98 kept.
