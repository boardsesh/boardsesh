# New benchmarks

How Boardsesh knows when a climb became a benchmark, so new ones can be shown to
climbers. A benchmark here is a `board_climb_stats` row whose
`benchmark_difficulty` is a real number above zero (`realBenchmarkCondition`).
Kilter calls these "Verified" climbs; every other board calls them benchmarks
(`benchmarkTerm` in `packages/shared/board-config/src/board-capabilities.ts`).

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
| `is_baseline`     | True for marks that were already there when the ledger started, or that tripped the breaker. |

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
- **Circuit breaker:** new marks are grouped by layout and by the UTC day they
  are dated. A group larger than max(200, 5% of the layout's current marks) is
  stored as baseline and logged as a warning. It exists for churn that is not a
  real release: a Kilter alias merge, a MoonBoard re-import. The largest real
  release seen so far, MoonBoard's 157 marks in the week of 2026-11-30, passes.

Running the diff again on the ledger it produced plans nothing.

## Production rollout

Migration `0362_new_benchmark_marks` also adds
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
