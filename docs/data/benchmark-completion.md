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
all V0, so "V0" counts the three. The "+" split matches every other screen:
6c is V5 and 6c+ is V5+, so they are two rows. A grade only gets a row when the
list has benchmarks at it. A Font climber sees every id on its own row, and "V
and Font" names the Font grades a row covers, "V5+ / 6C+" or "V0 / 4A–4C". One
helper decides the labels (`benchmarkGradeLabeller` in `@boardsesh/play-view`),
on the setup's own board: MoonBoard's 6A is V2, so its 6A+ is the only V3 and
reads "V3", never "V3+".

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
  `total`, the fit, `firstSendsInPeriod` and `completedGradesInPeriod`. Null
  when nothing is in scope.
- `setups`: every setup in scope with a benchmark send, most sends first (then
  the latest send). The setup picker's rows. Each carries its own
  `firstSendsInPeriod` and `completedGradesInPeriod`.
- `grades`: `{difficulty, done, total, completedOn}` easiest first, only grades
  with an entry. `completedOn` is the local date the last entry of the grade was
  first sent, once every entry is.
- `overall`: the setup's `done` and `total`.
- `closest`: the started, unfinished grade with the highest share done; ties go
  to fewer left, then the easier grade. It uses the id scale, so a client that
  merges labels recomputes it (`closestBenchmarkGrade`).
- `period` (with `month` or `year`): `firstSends`, up to three `examples`
  (hardest first, then the latest; each with its board, layout and angle,
  `climbName`, `frames`, `status`, `date` and a `renderBoard` for the
  thumbnail), and `completedGrades`, the grades finished in the period. See
  [The period](#the-period).

The counts are cumulative whatever the period: "23 of 31" is all time, and only
`period`, `firstSendsInPeriod` and `completedGradesInPeriod` look at the month or
year. The recap's benchmarks page reads `period` and each setup's period fields
(see [The recap page](#the-recap-page)); the Profile card reads the rest and
sends no month or year, so its `period` is null.

### The period

`period` says what happened in the month or year on **every setup in scope**,
not only on the setup the grades describe. Without `boardType` that is every
board: a climber with most of their sends on a Kilter who first sent two Tension
benchmarks in November gets `firstSends: 2` for November, though the default
setup is the Kilter one. With `boardType` (and `layoutId`) it is that board (and
layout).

- `firstSends` is the sum of `setups[].firstSendsInPeriod`. Each first send
  belongs to exactly one setup, so nothing is counted twice. A climb that is a
  benchmark at two angles is two list entries: first sent at both in the month,
  it counts twice, once per setup, and can be two examples.
- `examples` are the three hardest of those first sends across the scope, then
  the latest, then climb uuid, board and angle. Difficulty ids share one ladder
  on every board (MoonBoard labels some ids differently, but never reorders
  them), so "hardest" compares across boards. Each example names its board,
  layout and angle, so a client labels it on the right board.
- `completedGrades` is the answered setup's alone: the same ids as
  `setup.completedGradesInPeriod`. A grade is complete per list, and ids from
  two lists are two different grades ("every V4 on the Kilter at 40°" is not
  "every V4 on the Tension"), so they are never merged. Every setup's own
  completions are on `setups[].completedGradesInPeriod`.
- Naming a `setup` changes what `setup`, `grades`, `overall`, `closest` and
  `completedGrades` describe. It does not change `firstSends` or `examples`: the
  setup picker does not change what the climber did that month. A named setup
  outside the scope is not added to the period.
- With `month` or `year`, `period` is never null. A scope with nothing in it
  answers zero first sends and no examples.

The period costs no extra read. The per-setup counts come from the sends
already read for `setups`, and the three examples are drawn as before
(`examplesWithArt`: the climbs, the walls not already read, the climber's
boards). Grade rows are built only for a setup with a first send in the period,
since a grade is completed on one of its first sends' dates.

The pure builder is `buildProfileBenchmarks` in `@boardsesh/profile-stats`
(`summary/benchmarks.ts`). The resolver only reads rows.

## The recap page

The month and year recap stories on the mobile Profile (`profile-summary` flag)
read `period` for their benchmarks page. The month story runs sends, sessions,
weeks, top climb, grades, **benchmarks**, share; the year story puts it between
the grades page and the closing page in the same way. The page is there only
when `period.firstSends` is at least 1. Otherwise the story has no page, no gap
and no placeholder. The OG share cards and the www profile never draw it.

**The request.** One `profileBenchmarks` read per story open, with the story's
`month` or `year`, the story's `boardType` and `layoutId` (a year opened from
the push is every board) and no `setup` (`useRecapBenchmarks`). A month scope
knows its month before the summary answers, so both requests start together;
any other scope waits for the summary's recap month. Nothing is sent with the
flag off or while the route gate is closed. The answer is not persisted and a
failure is not retried.

**The wait.** Once the summary can play, the story waits at most 1 second
(`RECAP_BENCHMARKS_WAIT_MS`) for the benchmarks, behind the spinner it already
shows while the summary loads. Then it plays without the page. A summary with no
story never waits. The story is kept as it opened, so a late answer never adds
the page mid-story. The player never waits for art, so this is the only wait.
It exists because the summary usually comes from the cache and the benchmarks
never do. A server that predates the query or its fields answers with an error,
which reads as no page.

**What it shows**, built by `buildRecapBenchmarks`
(`summary/recap-benchmarks.ts`) and drawn by `RecapBenchmarksPage`:

1. The count, "4 Verified climbs first sent in December". It says "Verified"
   only when every setup with a first send is a Kilter
   (`benchmarkTermOfScope`), so a Kilter climber's two Tension benchmarks read
   "benchmarks".
2. Up to three grades finished in the period, hardest first, "Every V4 Verified
   climb on Kilter Original · 40°", then "+N more". Each line keeps its own
   board's word.
3. Up to three of `period.examples`, each its own board render through
   `useNativeClimbRender` with its grade, board, angle and date beside it as
   text.
4. "All time: 114 of 260 on Kilter Original · 40°" for the setup with the most
   first sends.

When the board art has no room (large text, a small phone), the page drops
things in this order. The all-time line goes first. Then climbs go, from the
last. Then grade lines fold into "+N more", from the easiest. One climb and one
grade always stay. VoiceOver reads the whole page as one sentence, everything
included.

**Merged grades.** A grade line has to be right, so only provable lines are
shown:

- On the answered setup the rows carry `completedOn`, so the lines merge the
  way the Profile card does (`mergeBenchmarkGradeRows`). In the V format, "V1"
  (5a and 5b) is finished in the period only when both parts are complete and
  the later of the two was completed in the period.
- Any other setup carries only `completedGradesInPeriod`. A grade counts when
  every id that reads as it is in that list, and is labelled from those ids.
  When 5b was finished in the period and 5a before it, the V1 line is left out,
  because the setup's grade rows are not in the answer. In the Font format
  every id is its own grade, so nothing is left out. Only catalogue grades
  enter this check: MoonBoard's 5+ and 6A finish V1 and V2 respectively,
  without requiring the 5B/5C ids retained for rounded community-grade labels.
- Grades on two setups are never merged. "Every V4 on the Kilter at 40°" and
  "every V4 on the Tension" are two lines.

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
