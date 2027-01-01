# Postgres query costs under the 4 GB cap

This is the reference for what our Postgres queries cost and which changes cut that cost. Production Postgres runs under a 4 GB memory cap with 1,024 MiB of shared_buffers ([how the cap was set](railway-cost-reduction.md#pg18-primary-4-gb-cap-september-26)). Unless dated separately, numbers come from the September 2026 query-cost audit. Before you add a query, index or job that touches a large table, read the section for that area.

Each number carries a tag that says where it came from. The tags are explained in [How this was measured](#how-this-was-measured).

- **(P)** measured on production
- **(R)** measured on the replica
- **(E)** estimated

## Summary

- **Quiet-day load:** 15,727 s of query time in the 15.3 h window (P), or about 24,700 s/day (E).
- **Savings:** changes C1 to C15 below remove about **9,000 s/day on a quiet day, roughly 36% (E)**. Days with several deploys save more, because each popular-configs stampede costs about 10,000 s (P).
- **Memory:**
  - Proposed reduction: about 0.87 GB of target index size (P, sum of the individually rounded September measurements), pending the C7 production migration and monitoring. `board_climb_similar` (763 MB total, about 483 MB of that in indexes) is kept — see [C7](#c7-index-and-table-drops) — so it is excluded from that estimate.
  - Added: at most about 100 MB (E).
  - Net projected change: about −0.77 GB on disk (E).
- **Offline-only:** moving reads onto the device helps only three families much: stats history, recommendation counts and followed-setter counts. See [Offline-only candidates](#offline-only-candidates).

## Profile and Home reads, 1 January 2027

The following statement timings (R) come from the homelab standby with
`EXPLAIN (ANALYZE, BUFFERS, TIMING OFF)`, JIT off and no parallel workers.
They are single samples on a changing cache, excluding network, rendering
and card enrichment. Use production telemetry to establish percentiles.

| Query | Earlier implementation | Revised implementation |
| --- | ---: | ---: |
| Shared sends, 657 distinct sends against a Kilter climb with 1,678 climbers | 4,306 ms, 1,071,147 buffer hits | 603 ms, 250,073 hits |
| Home session ids and totals, guest, first 20 plus one | Stopped at 12 seconds | 32 ms, 28,571 hits |
| Home session ids and totals, signed in, first 20 plus one | — | 35 ms, 31,221 hits |
| Same queries at offset 1,000, guest and signed in | — | 562 and 576 ms |

The overlap check counts distinct climbs. It only needs a preferred Aurora
twin lookup for people who have a restricted tick on that board type.
The two versions produced the same 229 matches and counts. Home walks the
time index for each session’s latest eligible tick, then aggregates all
eligible ticks for just those sessions. Both pages matched a full aggregation
with the same cheap candidate filter, for guests and the signed-in reader.
The comparisons used `EXCEPT ALL` in both directions within one read-only
snapshot per sample. Only aggregate measurements were retained.

## Known recurring jobs that rewrote data

Two scheduled jobs rewrote large amounts of data on every run without changing it. Check both before changing their schedules or steps.

1. **`refresh-content-model.yml` (Sundays 05:30 UTC):** its similarity step rebuilds `board_climb_similar`, and nothing reads that table. Remove the similarity step and keep the embeddings step. **Shipped: #5828.** (The table itself is kept for Climb2Vec — see [C7](#c7-index-and-table-drops) — only its weekly rebuild stopped.)
2. **`refresh-moonboard-wide-angle-estimates.yml` (Mondays 08:30 UTC):** rewrites 2.89M grade rows (P) each run. Every MoonBoard device then re-pulls about 1.2M rows (E). The job needs a no-op diff so it writes only rows that changed. Pause the cron until it has one. **Shipped: #5830.**

The rule for any sync or batch job: a write that changes nothing still costs WAL, and on offline-synced tables it bumps `sync_seq`, which makes every device re-pull the row. Skip unchanged rows with `IS DISTINCT FROM` or a `setWhere` over the SET columns.

## Ranked changes

Change IDs (C#) match the audit findings. Rows are in rank order.

**Shipped:** C1, C2, C3, C5, C6, C8, C10, C12, C13 (PR numbers in the Status column). C11 shipped earlier. C14 shipped in part. **Source addressed; rollout pending:** C7 in #5856 (production migration and monitoring) and C15 in #5858 (operator rollout and deployment monitoring). **Still open:** C4, C7 (production index migration and monitoring), C9, C14 (remaining job trims).

| Rank | C# | Status | Change | Saved per day | Memory (MB) | Effort | Migr. | Risk | Replica verdict | Offline-only? |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 | C1 | Shipped #5833 | Popular configs: no cache DEL on boot, one scheduled refresh, `required_set_ids <@` rewrite | 2,000–12,000 (E, deploy-dependent) | 0 | S–M | No | Low | speed confirmed; "0 mismatches" refuted | No (a CDN JSON option exists) |
| 2 | C2 | Shipped #5840 | searchClimbs stats path: split the grade filter, join grades after LIMIT | 2,500–4,000 (E) | 0 | S | No | Med | confirmed; min-only/max-only slowdown accepted | Partial, already local-first |
| 3 | C3 | Shipped #5838 | climbStatsHistory reads current board_climb_stats | 1,560–1,915 (E) | 0 (2.7 GB leaves the working set) | S | No | Low | confirmed | Yes, data on device |
| 4 | C4 | Open | Runaway guards: connection check, keepalives, per-service statement timeout, logging | caps tails ≥4,666 s per 16.2 h over 30 s (P) | 0 | S | No | Med | not re-tested | No |
| 5 | C5 | Shipped #5836 | Kilter catalog sync: skip unchanged stats rows, load self-aliases once, guard upserts, unnest | 600–1,700 (E) + about 1.9 GB WAL/day (E) | 0 | M | No | Med | stats half stronger; alias half smaller | No (it also cuts offline pulls) |
| 6 | C6 | Shipped #5838 | Recommendation counts: Redis cache, plus a CTE for misses on CROWD/AT_LEVEL only | 900–1,050 (E) | 0 | S | No | Low | weaker (HIDDEN_GEMS regresses) | Partial: the count can go local |
| 7 | C9 | Open | Popular sort: popularity side table with covering columns (Redis page cache first) | 600 (quiet) to 7,100 (contended) (E) | +65–130 (E) | M | Yes | Med | confirmed | Partial, already local |
| 8 | C7 | Source addressed #5856; migration and monitoring pending | Drop dead/duplicate indexes (`board_climb_similar` is kept, not dropped) | 150–350 (E) + write churn | −872 idx (P, sum of rounded September sizes) | S | Yes | Low–Med | not re-tested | No |
| 9 | C14 | Partial #5835, #5838 | Job trims: setter sitemap, snapshot export, grade backtest, neighbour gap scan, communityStats | 400–700 (E) | 0 | S–M | No | Low | not re-tested | No |
| 10 | C13 | Shipped #5835 | Web climb page: climb row first, alias lookup only on miss/unlisted | 350–375 (E) | 0 | S | No | Low | confirmed, bigger | No |
| 11 | C12 | Shipped #5838 | Followed-setter counts: early return on no follows, bind arrays | about 315 (E) | 0 | S | No | Low | confirmed, bigger | Yes, already local-first |
| 12 | C8 | Shipped #5838 | Discovery rail: cache the top-40 ranking, re-check visibility per request | 280–305 (E) | 0 | S | No | Low | confirmed, smaller | No |
| 13 | C10 | Shipped #5837 | You page: conditional userTicks joins, stop refetch on tick/resume | 200–500 (E) | 0 | S | No | Low | join trim confirmed | Yes, needs new data (L) |
| 14 | C11 | Shipped earlier #4968 | Similar-climbs read: already cached (Redis 1 h + singleFlight, #4968) | 0 (done) | 0 | — | No | — | already shipped | Already local on mobile |
| 15 | C15 | Source addressed #5858; rollout pending | Memory budget: parallel workers 0, smaller pools, pg-boss intervals | ceiling; wait time 500–700 (E) | −270 steady, −500 worst (E) | S | No | Low–Med | not re-tested | No |
| 16 | C16 | Shipped #5993 | Per-climb logs: Aurora twins worked out once per climb, not probed per log | not sized; cuts first-open latency, not daily load | 0 | S | No | Med | prod only | No (other climbers' logs are never on the device) |

## Details per change

### C1. Popular configs

- **What:** remove `publisher.del(REDIS_CACHE_KEY)` and the warm-up on boot. A pg-boss cron job computes the value daily and SETs it over the old one, under a cross-replica lock of at least 600 s. On a miss, readers get the stale value or `[]` and never run the SQL. Apply the same no-DEL fix to `warmRecentBetaLinksCache`.
- **Why:** 24 calls, 13,164 s, 548 s mean, 62M blocks read (P). Each deploy starts one copy per replica. Six ran at once (P).
- **Rewrite, measured:**
  - tension 10/8: 10,131 → 366 ms cold, 978 → 351 ms warm, 947k → 114k buffers (R).
  - kilter 8/24: 9,142 → 226 ms cold, 524 → 172 ms warm (R).
  - grasshopper 1/5: 611 → 233 ms (R).
  - Buffers fall about 8×. Cold time falls 25–40×, because the old query reads about 16k blocks per config (R).
- **Whole run:** the heaviest config (kilter 1/10, 283k climbs) takes 3.0 s with the rewrite: 1.22M buffers, mostly board_climb_stats PK probes, plus a 22.6 MB sort spill (R). All 47 configs take about 30 s (E). The old query on that config would exceed 25 s (E).
- **Results change (R):** the rewrite follows frames. The old query follows stale or junk holds rows.
  - tension 10/8: +31 climbs. 30 have a junk `hold_id=0` row.
  - kilter 8/24: −163 climbs, +1. The 163 have zero holds rows but need set 27.
  - grasshopper: identical.
  - Counts shift by up to about 2% per config, and every shift is a correction.
- **Where:** `packages/backend/src/graphql/resolvers/social/boards.ts:805-807, 849-865, 978-990, 1040-1070`; `packages/backend/src/server.ts:806`.
- **Caveats:**
  - Keep `totalAscents` as an Int.
  - Exclude `required_set_ids` NULL.
  - Diff all 47 rows and accept the corrections.
  - Update `popular-configs-stampede.test.ts`.

### C2. searchClimbs stats-driven path

- **What:** rank and cut the page from `board_climb_stats` + `board_climbs` alone, then LEFT JOIN `board_climb_grades` onto the `pageSize + 1` rows after LIMIT/OFFSET. The upstream grade range is split into `ROUND(display_difficulty::numeric, 0) <op> …` OR (`ROUND(display_difficulty::numeric, 0) IS NULL AND EXISTS(Boardsesh grade in band)`), for BETWEEN, `>=` and `<=` — the same answer as the old `COALESCE(ROUND(display_difficulty), ROUND(Boardsesh grade))` form. The EXISTS correlates to `board_climbs.uuid`, not to the stats row: correlating it to the stats row instead let the planner push the whole OR into the stats scan and, next to its 33x underestimate of the `board_climbs` array filters, drove a probe of every climb on the layout. The `ROUND(...) IS NULL` spelling (not a bare `display_difficulty IS NULL`) lets a narrow band BitmapOr straight out of `board_climb_stats_difficulty_rounded_idx`. The Boardsesh grade source, personal grades and cross-angle keep the old in-query join and COALESCE form. `countClimbs` is unchanged. No enable_* settings.
- **Measured (replica, warm, `max_parallel_workers_per_gather=0`, `random_page_cost=1.1`):**
  - Homewall V9-V11: 136k → 92k buffers, 231 → 187 ms. Cold, from the audit: reads 9,911 → 274, 4.7 → 0.38 s.
  - MoonBoard L3 V8-V9: 339k → 173k buffers (−49%), 544 → 313 ms. Cold, from the audit: reads fell 67%, 30,061 → 9,846.
  - Kilter Original V14-V16 (rare band, 6 matches): 1.06M → 12k buffers, 1,619 ms → 19 ms.
  - Kilter Original V0-V1 / V3-V4 / V6-V8: 584k buffers and 1.4–1.5 s each → 384-407 buffers and 0.8–1.4 ms.
  - **Known slowdown, in a shape production does not send:** a min-only or max-only range on Kilter Original is slower — `>= V11` goes 63 ms → 314 ms, `<= V0` goes 15 ms → 327 ms. Over the `pg_stat_statements` window, prod ran 6,006 BETWEEN calls and 2,566 no-grade calls on this path, and 0 min-only or max-only calls.
- **Rows:** identical, same order and count, on 24 of 24 board/band/page combinations (Kilter Original, Homewall, MoonBoard L3, Tension L10; bands V0–V16, min-only, max-only, no grade, quality sort, page 2, two unlimited pages) (R). MoonBoard L3 V8-V9 unlimited: 6,776 = 6,776 rows, 224 admitted only through the Boardsesh-grade fallback.
- **Sizing:** the family is 5,295 s in the window (P), about 8,300 s/day (E). MoonBoard is 60% of it and gains the least, so savings are 2,500–4,000 s/day (E).
- **Where:** `packages/db/src/queries/climbs/search-climbs.ts` (`selectPageThenJoinGrades` and `statsDrivenClimbFields`), `packages/db/src/queries/climbs/create-climb-filters.ts` (`statsRowGradeRangeSql` and `gradeValueSql`).
- **Caveats:** the narrow-band plan is pinned by `search-climbs-explain.integration.test.ts` (opt-in, dev DB only — not enforced by CI). `display_difficulty IS NULL` with a grades row present is covered by `climb-queries.test.ts`. The outer SELECT in `selectPageThenJoinGrades` hand-lists its columns rather than re-projecting `statsDrivenClimbFields()` (drizzle's subquery type has no index signature to map over); `search-climbs.test.ts` pins the two key sets together so a column added to one and forgotten in the other fails loudly instead of silently dropping from the rows.

#### Sparse-angle fallback (#4738)

When a descending ascents or quality page runs out of stats rows, `runStandardSearch` includes climbs without stats. For searches without stats filters or a personal grade join, it now ranks UUIDs with the same stats-presence, sort and UUID keys before fetching climb details and grades for the page plus one row. The outer query repeats the order. A climb UUID is unique, and each climb has at most one stats row and one grade row per board and angle. Grade ranges, personal grades and cross-angle searches keep their existing joins.

On the local development database, a MoonBoard 2016 list at 0° (sets 2, 3, 4, first 50 by ascents) returned identical rows. The fallback alone took 779 ms before and 49 ms after in a warm `EXPLAIN ANALYZE`. Shared block accesses dropped from 459,557 to 9,703 and grade index probes from 94,235 to 51. The query still ranks the full set of matching climbs. See [the web read deadline](db-connectivity.md) for how the two transactions share a budget.

### C3. climbStatsHistory

- **What:** select current `board_climb_stats` rows with `ascensionist_count > 0`, map `updated_at` to `createdAt`, and keep the spray visibility check. Give it its own rate-limit bucket. Delete the dead web `packages/web/app/components/charts/climb-analytics.tsx`.
- **Measured:**
  - Top Kilter climb: 2,860 ms cold / 15,730 reads → 1.25 ms / 18 buffers (R).
  - Median climb: 16.5 → 1.8 ms cold (R).
  - Prod: 1,787 reads per call, 6.04M blocks over 3,380 calls (P), about 5,300 calls/day (E).
  - The 79 s prod max was contention. A clean cold run is 2.9 s (R).
- **Output:** fresher, not identical. On the top climb 12 of 15 angles differ, up to +105 ascents, because the newest snapshot lags live stats by about a day (R).
- **Where:** `packages/backend/src/graphql/resolvers/climbs/queries.ts:583-631`.
- **Caveats:**
  - Angles whose count fell to 0 disappear.
  - Angles with NULL difficulty lose their bar (0.9% of kilter rows (P)).
  - Planning, 3–8 ms (R), now takes longer than execution. Skipping the spray subquery for non-spray boards is a later small win.

### C4. Runaway guards

- **What:** set `client_connection_check_interval=5s`, keepalives 60/10/3, `track_io_timing=on`, `log_lock_waits=on` and `log_temp_files=10MB`, on top of the `ALTER SYSTEM` settings from #5811 (see [the cap write-up](railway-cost-reduction.md#pg18-primary-4-gb-cap-september-26)). After C1 ships, set `DB_STATEMENT_TIMEOUT_MS=30000–60000` on backend and web only.
- **Why:** no statement timeout exists. Orphaned queries ran for over 30 min (P). 98 calls with a mean over 30 s used ≥4,666 s beyond 30 s in 16.2 h (P).
- **Caveats:**
  - Never `ALTER ROLE boardsesh_runtime`: kilter-sync's 80–135 s upserts (P) would fail.
  - A timeout before C1 leaves the popular-configs rail empty.
  - Set `temp_file_limit` only after C9.

### C5. Kilter catalog sync

- **Stats upsert:** `setWhere` over every SET column, plus a 24 h `upstream_synced_at` re-stamp clause if open question 2 says it is needed. The last pass re-stamped 399,189 rows, and at most 763 changed (≤0.19%) (R). Over 26 h, 98.5% were no-ops (R).
- **Self-aliases:** load every kilter self-alias once per run: 77 ms, 21.8k buffers (R). The old per-layout join costs about 1.69M buffers on every layout (R).
  - Do not use `ANY($uuids)` for layout 1. It takes 1.09 s, plus 263 ms planning and a 12.9 MB bind (R).
  - In the window this query had 12 calls, 1.9 s mean and 6.8 s max (P), so it is only 35–130 s/day (E).
- **Also:** alias upsert skip, wall-source `IS DISTINCT FROM` with `is_listed`, unnest batches (852 queryids become 1), user-sync touched keys, and self-heal watermark slack.
- **Offline side effect:** every no-op rewrite bumps `sync_seq`, so each device holding the layout re-pulls those rows. This fix shrinks the offline-sync-pull family too.
- **Where:** `packages/kilter-sync/src/sync/catalog-sync.ts:492, 579-617, 786, 1032-1103`, `packages/kilter-sync/src/sync/stats-repair.ts:314-354`, `packages/kilter-sync/src/sync/locations-sync.ts:193-213`.

### C6. Recommendation counts

- **What:** cache the user-independent count in Redis for 6 h (decided; the audit's range was 6–24 h) under `rec-count:v1:{type}:{board}:{layout}:{size}:{sets}:{angle}[:{band}]`. On a miss, use the `MATERIALIZED` stats CTE for **CROWD and AT_LEVEL only**. Leave HIDDEN_GEMS as it is. Shipped: the card count subtracts the viewer's own sends from the cached catalog count exactly (a live PK lookup, not a NOT EXISTS join), so nobody sees their own sends counted.
- **Measured:**
  - CROWD, top kilter config: 50,156 → 4,974 buffers, 485 → 17 ms warm (R).
  - CROWD, tension: 228k → 52k buffers, 462 → 184 ms (R).
  - AT_LEVEL: 4–16× faster (R).
  - HIDDEN_GEMS: gets worse, from 18.5k to 46.5k buffers and 68 to 405 ms (R).
  - Counts identical in 9 of 9 cases (R).
- **Why the cache matters most:** for heavy tickers the per-user ticks NOT EXISTS is 31k of the 52k buffers (R), and only a user-agnostic key removes it.
- **Where:** `packages/db/src/queries/recommendations/recommendation-query.ts:34-146`, `packages/backend/src/graphql/resolvers/playlists/queries/smart-playlists.ts:506-513`. `useSmartPlaylistCounts` is live (`packages/mobile/app/(tabs)/discover/index.tsx:163`). Keep the hero count exact.

### C9. Popular sort

- **What:** a `board_climb_popularity` side table per angle, with covering `display_difficulty` and `ascensionist_count`, indexed on `(board_type, angle, total DESC, climb_uuid DESC)` and refreshed incrementally. Ship a 10 min Redis page cache first.
- **Measured:**
  - Baseline: 1.6–2.7 s, 460k buffers, about 91 MB temp. The most common shape: 2.9–3.9 s, 1.36M buffers (R).
  - Prod: 20.2 s mean, 2.27M reads, about 2.4 GB temp per call (P). The replica does not reproduce this.
  - Side-table simulation: 2.3–2.5 ms, about 410 buffers, rows identical (R).
  - Hard band without covering columns: 1.09 s and 276k buffers (R). With them: 2.4 ms (R).
- **Not measured:** refresh cost, climbs with no stats row, deep OFFSET pages.
- **Caveats:** never add a column to `board_climbs`, because the sync trigger bumps `sync_seq`. Pair it with an OFFSET cap.

### C7. Index and table drops

- **Drop:**
  - stats v1 covering indexes (470 MB (P); they are prefixes of v2);
  - `board_climb_neighbors_rank_idx` (256 MB (P));
  - the small unused indexes from the audit findings and `boardsesh_ticks_sync_pending_idx`.
- **Keep:** `board_climb_similar` and its indexes (763 MB (P) total, about 483 MB of that in indexes; 0 scans today). **Decided:** the owner is keeping the table for future Climb2Vec work ([`docs/data/climb2vec.md`](../data/climb2vec.md) phase 3a) instead of dropping it. Its weekly rebuild already stopped (#5828), so it costs no write churn while it sits unread.
- **Declare** `board_climbs_layout_filter_idx` IF NOT EXISTS (557k scans (P)).
- **Source addressed: #5856; production migration and monitoring pending.** Migration `0250_drop_unused_indexes` targets 10 indexes whose individually rounded production sizes total about 872 MB (P, September 2026): both v1 stats covering indexes, `board_climb_neighbors_rank_idx`, `boardsesh_ticks_sync_pending_idx`, `board_climb_events_board_confirmed_at_idx` and `_board_climb_idx`, `board_setter_stats_score_idx`, and the `board_climbs` `board_type`, `edges` and `characteristics` indexes. This is a dated audit estimate, not a current remeasurement; disk reclamation is not verified until the migration runs and is monitored.
- The PR runbook documents optional owner-run `DROP INDEX CONCURRENTLY` operations and their rollback definitions separately from the migration; they are not reported as performed. Before deployment, use a read-only preflight against the current production ledger and current journal to confirm the actual pending migration set contains only `0250_drop_unused_indexes`. Repeat immediately before deployment after any migration merges. If another migration is pending, stop and reconcile the order and lock budget before proceeding.
- `board_climbs_layout_filter_idx` is a strict prefix of `board_climbs_search_filter_idx`; it is kept because it is half the size (7 MB vs 14 MB) and the planner picks it for layout-only scans (560k scans vs 30k (P)). Use `SET LOCAL lock_timeout='3s'` with retry.

### C14. Job trims

- **Sitemap:** Redis-shared setter list, MoonBoard EXISTS gate, `item_count` from `sitemap_shard_refreshes`. 145–355 s/day (E). Shipped in #5835: the EXISTS gate and `item_count`. Open: the Redis-shared setter list.
- **Snapshot export:** in-stream watermark, about 78 s/day and 9.8M reads/day (E). Open.
- **Grade job:** skip an unchanged backtest, or use a hash join (3.2M → 248k reads (P)). Add a keyset cursor. Open.
- **Neighbour job:** `updateClimb` deletes only its own list, and the gap scan runs weekly. Since #5770 this job serves only web and old binaries. Open.
- **communityStats:** 1 h Redis plus a 21,600 s revalidate. 110–170 s/day (E). Shipped: the 1 h Redis cache (#5838).

### C13. Web climb page

- **What:** select the climb row first with `is_listed`. Look up an alias only on a miss or an unlisted row.
- **Measured:**
  - 200 renders: 148.8 → 7.4 ms cold, with all 240 reads gone (R).
  - 0 of 400 sampled listed climbs needed an alias (R).
  - The alias statement cost 239 s in the window (P), about 375 s/day (E), and nearly all of it goes.
- **Caveats:**
  - 4 listed kilter self-rows need explicit handling (R).
  - 9,596 unlisted MoonBoard husks must route to the alias lookup (R).
  - Also fix the real bug: stats, similar, beta and cache tags are keyed on the unresolved uuid.

### C12. Followed-setter counts

- **What:** resolve the follow lists in JS. If they are empty, return `[]`. Otherwise bind `setter_username = ANY($1) OR user_id = ANY($2)`.
- **Measured:**
  - Before: 320–460 ms warm and 40k buffers, even with 0 rows (R).
  - After, with follows: 48.7 ms warm and 541 buffers, rows identical (R).
  - After, empty list: no query.
- **Sizing:** 708 calls and 207 s in the window (P), about 325 s/day (E).
- **Follow-up:** 45 of the 48 ms is a `required_set_ids` GIN BitmapAnd. The useful work is about 3 ms (R).
- **Caveats:** keep the correlated form for the crew feed. No `is_draft=false` inside the user_id arm.

### C8. Board-discovery rail

- **What:** cache the LIMIT 40 result for 10–15 min under `board-discovery:v1:{gymUuid|all}`, behind singleFlight. Re-check visibility and the spray EXISTS per request.
- **Measured:**
  - Before: 160 ms warm, 62k buffers (R).
  - Re-check: 0.7–1 ms, 182 buffers, rows identical (R).
- **Sizing:** 1,059 calls and 205.9 s in the window (P), about 323 s/day (E).

### C10. You page

- **userTicks:** join grades and ratings only when the selection asks for them. Buffers fall 30,013 → 19,687 (−34%), executor time about 104 → 65 ms, planning 22 → 6 ms, rows identical (R). The ratings join is a full 629-page seq scan on every call (R). The join trim is worth 50–90 s/day (E).
- **profileBenchmarks (new read, #8682):** one statement per call over the climber's newest 20,000 sends, plus each board's benchmark list cached in process for 30 minutes. No new index. The privacy rules run on the benchmark sends only. On the dev database (not R or P) an anonymous read of a 5,483-send logbook takes 64 ms warm and 29,666 buffer hits (118,129 with the privacy rules on every send); a naive join took 23.7 s because the planner expects 1 benchmark row. Plans and limits: [Benchmark completion](../data/benchmark-completion.md#costs).
- **Refetch:** `refetchType:'none'` on tick invalidations, `refetchOnWindowFocus:false`, `staleTime` 30 min, and the invalidate keys fixed. The database effect was not measurable. **Decided:** the 30 min `staleTime` applies everywhere this data loads, including when viewing another climber's profile, not just your own You page.

### C11. Similar-climbs read

Already shipped. The `similarClimbs` resolver reads through `findSimilarClimbsCached` (`packages/backend/src/graphql/resolvers/climbs/similar-climbs-cache.ts`): Redis for 1 h plus singleFlight (#4968). The audit counted it as pending by mistake. What remains is cache misses, one per climb per hour. Mobile is already local-only (#5770), so those misses come from www SSR, admins and old binaries. No further change is planned.

### C15. Memory budget

- Run `ADMIN_DATABASE_URL=... vp run db:verify-serial-plan` (from `packages/db`; the logic lives in `scripts/serial-plan-default.ts`). The repo contract is 0 parallel workers per gather and the live value was 2 (P).
- After C1 and this PR's code defaults: backend pool 5 and pg-boss 2; the web pool remains explicitly at 10, and sync daemons remain at 5. A web cap of 4 and a daemon cap of 3 are both operator changes: `DB_POOL_MAX=4` on `boardsesh-web` and `DB_POOL_MAX=3` in the sync host's `sync.env`; see docs/operations/db-connectivity.md, "Pool budgets and pg-boss timers".
- pg-boss: `flowIntervalSeconds 3600`, `cronMonitorIntervalSeconds 45`, `monitorIntervalSeconds ≤120`.
- Keep `max_connections=100`. Consider lowering it only after supported pool caps are applied and a week of deploy peaks stays below 45; the projected 67-connection drain exceeds the 57 application slots available at `max_connections=60`.

### C16. Per-climb logs (climbLogs, followingClimbAscents)

- **What:** `notAuroraTwinDuplicateWithin` replaces the per-row twin lookup on the readers that list every climber's logs on one climb. The climb's Aurora-pull rows that share user, angle and instant with another row go into a materialized CTE, the pair rule runs over those, and the hidden ids are dropped.
- **Why it mattered:** the per-row lookup probed a tick index once per log, each probe on a page the query read for no other reason. On 2026-10-04 one page read from disk cost 30 ms to 6.6 s (P, #5994), so the cost was the page count, not the plan.
- **Measured (P), climbs not opened that day:**
  - Kilter, 1,167 logs: 39.5 s and 560 disk reads before. Similar climbs after: 4.7–10.5 s and 12–37 reads.
  - Tension, 211 logs: 63.2 s and 223 reads before. Similar climbs after: 6.9–7.7 s and 13–18 reads.
  - With the pages in memory: 6–8 ms before, 3–7 ms after.
  - Since launch, `climbLogs` one-row-per-climber averaged 1.5–11.7 s against a 5–86 ms best case (P).
- **Rows:** identical to the per-row rule on 15 climbs and on every log of the 8 climbs that hold a twin group (P).
- **Not measured:** the full statement cold after the collision filter was added in review; the filter changes CPU, not page reads. `followingClimbAscents` at hundreds of follows.
- **Caveats:** the remaining reads are the climb's own log pages and the joins for the page of rows. `ticks` and `userTicks` keep the per-row rule: one climber's rows, where the probe lands on pages already read.

## Write-path additions

**`logbook_changes` (partner logbook feed).** Every tick insert, delete and public-column update now also appends one row in the same transaction, through a trigger on `boardsesh_ticks`. Measured locally on PostgreSQL 18.6 against 3M synthetic ticks with all 15 production indexes (E; see [What it costs](../integrations/integration-platform.md#what-it-costs) for the method): the trigger takes p50 113 µs on a native insert, 153 µs on a public-column update and 151 µs on an Aurora-pull insert, which adds the twin lookup. A bookkeeping-only update (a Kilter PowerSync redelivery) stops at the trigger's `WHEN` clause and calls nothing. About 275 bytes per change row including its indexes with 36-character ids (E). A native tick that later joins an inferred session writes two rows, because `session_id` advances the public `updated_at`, so 90 days at 11,000 ticks a day is 270 to 545 MB (E). WAL: about +0.2 to 1.0 KB per write on 15 to 21 KB, at most about 22 MB a day (E). Rows are deleted after 90 days by the daily `prune-logbook-changes` job, in fenced batches of 500 that walk the primary key: about 17 pages a batch and 46 ms warm for 40 batches (E, PostgreSQL 15, 1.8M synthetic rows). Production writes about 674 change rows every 30 minutes (P, November 2026), about 32,000 a day and about 2.9M rows at 90 days, so a day's run is about 65 batches and about 3,100 cold pages (about 93 s at 30 ms a page) when the index entries of up to 18 days of earlier deletions are still waiting for autovacuum (E; see [background-workers.md](../backend/background-workers.md)).

**`logbook_snapshots` and `logbook_snapshot_chunks` (migration 0298, partner logbook bootstrap).** Nothing reads them until the logbook routes ship. A full snapshot is built one chunk of 200 ticks per short transaction with a 5 s statement timeout and a forced nested-loop plan, so no transaction spans the build and a chunk's cost does not grow with its position. At most 2 chunks copy at once. Measured locally (E; PostgreSQL 18.6, 4 GB, 15 indexes, 99,500 scattered Aurora-pull ticks, 300,000 aliases, see [What it costs](../integrations/integration-platform.md#what-it-costs)): build about 5 s over 498 transactions, about 1,800 buffers per warm chunk at any position, worst 562 cold pages when every chunk starts with shared buffers evicted (270,477 for the build), about 36,300 for a build evicted once at the start, 9.6 MB stored, 9.8 MB WAL. Without the forced plan a middle chunk touched 50,350 buffers and read 26,766 cold pages. Cold page reads are the real cost on the primary: at 30 ms for one cold page (P, #5994, measured during a Railway storage incident, so probably high) the worst chunk is 16.9 s, so it times out three times and succeeds on the fourth call, and a 100,000-tick build is about 18 minutes from a cold start. A build that cannot finish a chunk within 20 timeouts in a row ends as `stalled`. A build has 3 hours; a finished snapshot is readable for 1 hour, and expired rows are deleted by `reclaim-logbook-snapshots` every 15 minutes.

## Offline-only candidates

Every move here is JS-only and ships by OTA from `main`. New data must go in a side artifact, not the main per-layout artifact, because shipped binaries reject unknown tables. Downloads are opt-in (`autoOfflineBoards=false`). The share of users with downloads is unknown. Measure it with `Offline Board Download Completed` against native DAU. The Expo browser app and www have no SQLite.

| Move | What moves | Native users without a download, and browser-app users, lose | Server s/day |
|---|---|---|---|
| C3 stats history → local | Register `CLIMB_STATS_HISTORY` in `offlineAwareRequest`. Resolve from local `board_climb_stats`. Switch `useClimbStatsHistory` (`packages/mobile/src/lib/graphql/hooks/index.ts`) off `getHttpClient`. | Local-only: angle badges. Local-first plus C3: nothing. | Local-only 1,560–1,915 (E) |
| C6 recommendation count → local | COUNT from local board_climbs, stats and ticks behind `useSmartPlaylistCounts`. The ranked list stays on the server: it needs setter_score and send_count_30d. | Local-only: Discover card counts. | Local-only 900–1,050 (E) |
| C12 setter counts local-only | Already local-first: the followed-setter count is `GET_SETTER_STATS` with `onlyFollowedAuthors`, registered as an offline operation in `packages/mobile/src/lib/graphql/offline-request.ts`. Set `networkPolicy: 'local-only'`. | The "Following" chip. 88% of calls return nothing today (P). | 170–325 (E); C12 gets most of it anyway |
| Search count local-only | `useSearchClimbsCount` returns null when it cannot serve locally. | The "Show N climbs" preview, probably for most users. | 182–300 (E) |
| Hold-state search local | Lift the `hasHoldState` decline and answer from the device holds index. | Nothing, unless it is made local-only. | 50–640 uncontended (E) |
| Favorites reader | Done for the app: which climbs are saved is read from the phone's `user_favorites`. Older app versions still ask per climb. | Nothing on native. | 10–40 (E) |

- **Already local:** C2 search (local-first), the C9 popular sort, C11 similar climbs. Server load there comes from boards that are not downloaded, the browser app and www. Turning on `autoOfflineBoards`, or prompting a download on first board open over Wi-Fi, would move more of it. How much is unknown.
- **C1 alternative (not offline):** the export job publishes the 47-row ranking as JSON next to the snapshot manifest. Nobody loses anything.
- **C10 (L):** a self-view You page from local ticks needs `layout_id` on local ticks (v11 plus a full re-pull), and it lacks grades for boards that are not downloaded.
- **Cost side:** offline-sync-pull and grade-sync grow with every move above. C5 and the wide-angle no-op diff come first.

## Rejected or weakened

- **C1 "0 mismatches":** refuted (R). The counts correct by up to 2%. Diff and accept.
- **C2 at 3,500–5,500 s/day:** weakened to 2,500–4,000 (E).
- **C2 rewrite as first written in the audit report:** rejected. Correlating the EXISTS fallback to the stats row and testing a bare `display_difficulty IS NULL` regressed Kilter Original (8 ms–1.4 s → 1.9 s) and min-only searches (63 ms → 1.9 s). Fixed by correlating to `board_climbs.uuid` and testing `ROUND(display_difficulty::numeric, 0) IS NULL` instead — see [C2](#c2-searchclimbs-stats-driven-path).
- **C5 `ANY($uuids)` alias probe:** rejected for large layouts (R). Use load-once. The "6.8 s mean" first reported was the max (P).
- **C6 CTE on HIDDEN_GEMS:** rejected. 2.5× more buffers and 6× slower (R).
- **C8 at 340–650 s/day:** only about 323 s/day exists (P→E).
- **SET LOCAL enable_bitmapscan/enable_sort=off:** rejected. 12 s and 136k buffers on a small MoonBoard layout; 240× worse name search.
- **CREATE STATISTICS for search:** rejected. It cannot fix array-operator misestimates.
- **History covering index (1.5–1.7 GB):** rejected. C3 makes it unnecessary.
- **VACUUM of stats history as a speed fix:** weakened to hygiene only.
- **Dropping the history surrogate PK:** deferred. It saves disk only.
- **Stats REINDEX before C5:** deferred. The holds and grades PK REINDEX is fine.
- **Folding the alias lookup into the climb select:** rejected. It saves only 10–35 s/day.
- **Export or grade reads from the DR standby:** rejected (primary-only rule).
- **Dropping the kilter live-import seq floor:** rejected.
- **eligibleViewers cache:** rejected; it is the revocation guard.
- **Widening boardsesh_ticks_climb_idx:** rejected (+40 MB).
- **Board-stats TTL of 24 h:** weakened to 1–6 h.
- **Similar-climbs K=12:** rejected.
- **Search count local-only:** a product call (see the offline section).
- **`LIMIT 1001` count:** rejected.
- **Hold-state search offline:** deferred (M).
- **Retiring board_climb_holds:** deferred (L).
- **Kilter catalog cooldown:** at most 3–4 h.
- **autovacuum_work_mem:** cosmetic.
- **postgres.js LIFO patch:** low priority.
- **Wide-angle row deletion:** a product call.
- **MoonBoard grade-sync layout index:** rejected.
- **Popular-configs inline aggregate:** rejected (34.9 s (P)).
- **Live Jaccard admin routing:** saves 0; kept as a guard only.

## Order of work

Nothing here is native, so everything ships from `main`. The `totalAscents`, `totalCount` and `climbStatsHistory` shapes stay the same. Migrations use `vp run build:db && vp exec drizzle-kit generate`, and each generated `.sql` is read before commit.

1. **Backend:** C1 (no-DEL, lock, pg-boss cron, rewrite, 47-row diff) and the `warmRecentBetaLinksCache` fix.
2. **CI and scripts:** drop the similarity step and add the MoonBoard wide-angle no-op diff (see [Known recurring jobs](#known-recurring-jobs-that-rewrote-data)).
3. **Config and env:** C4 settings and `db:verify-serial-plan`. After step 1: the statement timeout, pools and pg-boss intervals (C15).
4. **packages/db:** C2 with the rare-band test.
5. **Backend resolvers:** C3, C6 (cache plus the CROWD/AT_LEVEL CTE), C8, C12, the communityStats cache and a 6 h board-stats TTL.
6. **kilter-sync:** C5 with load-once self-aliases.
7. **Web:** C13, the sitemap EXISTS gate, summary-row counts, communityStats revalidate.
8. **Mobile JS OTA:** C10 refetch policy and trimmed GET_USER_TICKS, local-first C3, favorites reader. Optional local-only moves wait on open question 4.
9. **Jobs:** C14.
10. **Migration A:** C7 index drops (not `board_climb_similar` — kept, see [C7](#c7-index-and-table-drops)), `board_climbs_layout_filter_idx` IF NOT EXISTS, kilter_recent partial index.
11. ~~**Migration B (after approval):** DROP TABLE `board_climb_similar`~~ — decided against; the table stays for Climb2Vec.
12. **Migration C (M):** the C9 side table, after its Redis page cache ships in step 5.
13. **Later (L):** `layout_id` on stats and grades, a keyset search cursor, the ops-run REINDEX.

## How this was measured

- **Window:** `pg_stat_statements` was reset at 2026-09-25 09:11 UTC and read at about 00:30 UTC on 2026-09-26, a 15.3 h window. Every per-day figure is the window total × 1.57.
- **Restart:** the prod postmaster restarted at 00:08 UTC on 2026-09-26. That was a clean config redeploy, not an out-of-memory kill.
- **(P) production:** totals, call counts, means and block counts from `pg_stat_statements`, plus table and index sizes and scan counts from the catalog. Live timings taken on prod during the audit were noisy, so they are not used as baselines.
- **(R) replica:** the homelab DR standby, PG 18.6, with 2 GB shared_buffers against prod's 1 GB and no other load. Its buffer counts and plan shapes are reliable. Its warm timings are optimistic. Prod planner settings were forced where they change the plan: `random_page_cost=1.1`, `jit=off`, `max_parallel_workers_per_gather=0`. "Cold" means the first run after the relevant pages left the cache; "warm" means a repeat run.
- **(E) estimate:** derived from (P) and (R) numbers, for example a window total scaled to a day, or a replica speedup applied to a prod total.
- **Re-measuring:** reset `pg_stat_statements` on a quiet day after steps 1–5 of the order of work ship, and compare against the numbers here.

## Open questions

1. **Data deletion — decided:** keep `board_climb_similar`. The Climb2Vec blend is still planned ([`docs/data/climb2vec.md`](../data/climb2vec.md) phase 3a), so the table is not dropped (see [C7](#c7-index-and-table-drops)).
2. **`upstream_synced_at` readers — answered (#5836):** yes. The tick-recompute absorption rule reads it (`packages/db/src/queries/climb-stats/recompute.ts`), so C5 ships the 24 h re-stamp clause, narrowed to rows with Boardsesh ascents.
3. **Staleness:**
   - Recommendation counts exclude your own sends — shipped (#5838): the card count is the cached catalog count minus an exact live count of the viewer's own sends.
   - Popular rail: up to 24 h stale, with counts corrected by up to 2% — **decided**, shipped (#5833, daily cron).
   - Discovery rail: up to 15 min stale — **decided**, shipped (#5838).
4. **Offline-only trade-offs — decided:** ship local-first only. Don't hide filter-sheet counts, Discover counts or the Following chip for boards that are not downloaded or for the browser app; they keep falling back to the server instead.
5. **C2 min-only/max-only shape — decided:** accept the slowdown on Kilter Original (63 → 314 ms, 15 → 327 ms warm (R)), no guard. Prod still sends 0 such calls (shipped as-is in #5840).
6. **Stats-history snapshot:** now that C3 has shipped (#5838), can it become change-only? The `packages/db/src/queries/grade-model/gates.ts` backtest assumes a full weekly cross-section.
7. **Setter sitemap:** does it earn search traffic? If not, removing it saves about 270 s/day (E).
8. **Deploy cadence and replica count:** these set the real size of C1.
9. **Wide-angle grades:** keep materialising all 15 MoonBoard angles?
