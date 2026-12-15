# Benchmark completion

How the Profile counts a climber's benchmarks (Verified climbs on Kilter): "23
of 31 V4 benchmarks", per grade, on one board, layout and angle. Climbers chase
these lists grade by grade, so the count has to match what they would tick off
by hand. Epic #8682; the query is `profileBenchmarks`.

What a benchmark is, and why NaN is never one, is in
[New benchmarks](new-benchmarks.md). This page covers the counting.

## The denominator

A list is counted per **setup**: board type, layout and angle. "V4 benchmarks"
means the list entries of one setup whose grade reads V4.

A list entry is a `board_climb_stats` row that:

- is a real mark (`realBenchmarkCondition`: above zero, never NaN);
- belongs to a climb with a layout that is listed, published (not a draft), not
  hidden by moderation, and not a withdrawn or unreleased catalogue climb
  (`unavailableCatalogClimbCondition`);
- is not on a climb merged into another (`board_climb_aliases` with
  `canonical_uuid <> alias_uuid`). The nightly diff moves that mark to the
  canonical climb, and every tick on either climb resolves to the canonical one.

The entry's grade is `ROUND(benchmark_difficulty)` on the board's difficulty-id
scale: the list's own grade, never the crowd's or the Boardsesh grade. The
client labels it. Ids that read alike in the climber's grade format share one
row on the phone (`mergeBenchmarkGradeRows`): in the V format 4a, 4b and 4c are
all V0, so "V0" counts the three. 6b and 6b+ are both V4 in the catalogue, so
"V4" counts both: a benchmark list has no "V4+" row, though other screens label
6b+ that way. A Font climber sees every id on its own row, and "V and Font"
names the span, "V4 / 6B – 6B+". One helper decides the labels
(`benchmarkGradeLabeller` in `@boardsesh/play-view`), on the setup's own board:
MoonBoard's 6A is V2, so its 6A+ is the only V3.

### Fit to the climber's wall

A 7x10 Kilter cannot hold every climb on the 12x12 list, and nobody chases
climbs their wall cannot set. So the list is narrowed to the climber's wall when
that is cheap to know:

- The wall is the logged board (`boardsesh_ticks.board_id`) with the most
  benchmark sends on that layout. Ties go to the wall with the newest send, then
  the lower id (`benchmarkWallsByLayout`).
- An entry fits when the wall's size is in `compatible_size_ids` (size-scoped
  boards only; a MoonBoard has one size) and every `required_set_ids` set is on
  the wall. A null field tests nothing, as in `playlistBoardScopeConditions`.
- No wall known (sends logged without a board) means every size and set counts.
- A sent benchmark that does not fit still counts on both sides, so `done` never
  exceeds `total`.

The fit costs one `user_boards` read by primary key. The setup response returns
the `sizeId` and `setIds` it counted for.

## What counts as done

- A **flash or send** of the entry's climb at the entry's angle. Attempts never
  count. A send at 40° says nothing about the 45° entry.
- A send of an alias resolves to its canonical climb, so a merged climb counts
  once. Repeats count once; the earliest send dates it.
- Only ticks the viewer may see, by the logbook's rules
  (`logbook-visibility.ts`, as `userTicks` and `profileSummary`). A private
  profile shows a stranger only what its owner made public, often nothing: the
  response then has no setup, never an error.
- The newest 20,000 sends per request (`BENCHMARK_SENDS_MAX`), the size of the
  cap `profileSummary` uses, taken before the privacy rules so it bounds the
  work for every viewer. A benchmark first sent before that window and repeated
  inside it is dated by its oldest repeat in the window.
- A climb that leaves the list leaves `done` too: the count is always against
  today's list.

## Boards

| Board | Term | Marks |
| --- | --- | --- |
| Kilter | Verified | One per climb and angle in `board_climb_stats`. |
| Tension, Decoy, Grasshopper, So iLL | Benchmark | Per climb and angle, from the Aurora catalogue. |
| MoonBoard | Benchmark | Per climb and stored angle. Fit tests sets only: a MoonBoard has one size. |
| Other boards | Benchmark | Counted the same way once they have marks. A board with none gets no setup, and the Profile hides the card. |
| Spray walls | None | Never a list; their sends are never read. |

## The query: `profileBenchmarks`

```graphql
profileBenchmarks(userId: ID!, input: ProfileBenchmarksInput!): ProfileBenchmarks!
```

Input: `boardType` and `layoutId` (the Profile scope; missing means every
board), `setup` (`{boardType, layoutId, angle}`; missing means the setup with
the most benchmark sends), `month` (`YYYY-MM`) or `year` for the period, and
`timeZone` (IANA, default UTC).

Output:

- `setup`: the setup the grades describe, with `benchmarkTerm`, `done`,
  `total`, the fit, and `firstSendsInPeriod`. Null when nothing is in scope.
- `setups`: every setup in scope with a benchmark send, most sends first (then
  the latest send). The setup picker's rows.
- `grades`: `{difficulty, done, total, completedOn}` easiest first, only grades
  with an entry. `completedOn` is the local date the last entry of the grade was
  first sent, once every entry is.
- `overall`: the setup's `done` and `total`.
- `closest`: the started, unfinished grade with the highest share done; ties go
  to fewer left, then the easier grade. It uses the id scale, so a client that
  merges labels recomputes it (`closestBenchmarkGrade`).
- `period` (with `month` or `year`): `firstSends`, up to three `examples`
  (hardest first, then the latest; each with `climbName`, `frames`, `status`,
  `date` and a `renderBoard` for the thumbnail), and `completedGrades`, the
  grades finished in the period.

The counts are cumulative whatever the period: "23 of 31" is all time, and only
`period` and `firstSendsInPeriod` look at the month or year. The recap pages read
`period`; the Profile card reads the rest.

The pure builder is `buildProfileBenchmarks` in `@boardsesh/profile-stats`
(`summary/benchmarks.ts`). The resolver only reads rows.

## Costs

**Lists.** Each board's list is read once per process per 30 minutes
(`BENCHMARK_LIST_TTL_MS`, `BoundedTtlCache` plus `singleFlight`), through the
partial `board_climb_stats_real_benchmark_idx` and one `board_climbs` primary-key
probe per mark. On the dev database a list read takes 18-47 ms warm and up to
287 ms cold (MoonBoard, 2,922 entries, 8,119 pages read). The dev database's
lists total about 7,100 entries. Its Kilter list is partial: 627 of the roughly
5,000 Verified climbs.

**Sends.** One statement per request (`benchmarkSendsQuery`), in two steps.
Step one reads the climber's newest 20,000 sends on the board with no privacy
rule, and checks each for a real mark at its angle in a select-list `EXISTS`.
It only names candidate ticks. Step two is the logbook's own read, with every
privacy rule and join of `userTicks`, restricted to those candidates, and keeps
the first send per benchmark.

Three things shaped it:

- Postgres multiplies the three null-excluding tests in `realBenchmarkCondition`
  as if independent, so it expects 1 benchmark row where there are thousands.
  As a join, it drove from the benchmark index into every tick at the same angle
  and ran the privacy checks 1.3 million times. A select-list `EXISTS` is never
  turned into a join; the `LIMIT` keeps step one from being flattened.
- The logbook's privacy checks cost a stranger about 13 pages a tick. Run on
  every send, they were most of the read. Run on the benchmark sends alone they
  are a few hundred pages, and the `LIMIT` in step one bounds the rest whatever
  the logbook's size.
- The privacy subqueries push the estimate past `jit_above_cost`, and compiling
  them took 300 ms. The read sets `jit = off` for its own transaction, as
  `comments.ts` does.

`EXPLAIN (ANALYZE, BUFFERS)` on the dev database (PG 18.6, serial plan, JIT off)
for a fixture climber with 5,483 sends on three boards. "Join" is the first
shape, "one step" ran the privacy rules on every send:

| Read | Join | One step | Two steps | Buffers, one step | Buffers, two steps |
| --- | --- | --- | --- | --- | --- |
| Own profile, Kilter | 814 ms | 24 ms | 21 ms | 19,560 hit | 18,771 hit |
| Own profile, every board | not measured | 56 ms | 52 ms | 48,717 hit | 28,966 hit |
| Anonymous, MoonBoard | not measured | 50 ms | 30 ms | 48,540 hit | 20,823 hit |
| Anonymous, every board | 23,665 ms | 108 ms | 64 ms | 118,129 hit | 29,666 hit |

Planning takes 4-9 ms. With production's `random_page_cost = 1.1` the plan and
the buffers are the same. The dev database fits in memory, so these are warm
numbers; a production cold read costs more per page (see
[Postgres query costs](../operations/postgres-query-costs.md)). Of the 29,666
buffers, about 6,500 are one pass over the benchmark index (fixed per request)
and the rest grow with the climber's sends: about 4 buffers per send, the alias
probe and the tick itself. A 20,000-send logbook is about 90,000 buffers for any
viewer; with the privacy rules on every send it was about 430,000 for a stranger.

No index was added. Every read uses existing indexes, and no migration is part
of this feature.

**Rate limit.** 30 calls per minute per signed-in reader or IP
(`PROFILE_BENCHMARKS_RATE_LIMIT`).

## Not built

- **"Unsent benchmarks at this grade" in the Climbs tab.** The climb list's grade
  filter reads the crowd grade, not the list's grade, so it cannot express this
  cheaply. A benchmark-grade filter would make the link possible.
- **Community or classic lists.** The ledger reserves those kinds; nothing
  counts them yet.
