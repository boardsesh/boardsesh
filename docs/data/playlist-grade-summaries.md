# Playlist grade summaries

A playlist card shows the grade spread of its climbs ("V3–V5"), and `discoverPlaylists` can filter community playlists by grade. Both read `playlist_grade_summaries`, one precomputed row per playlist. Issue #6217.

## The table

`playlist_grade_summaries` has one row per playlist with at least one graded climb. The key is `playlist_id`, which cascades from `playlists`.

| Column | Meaning |
|---|---|
| `board_type` | Copy of `playlists.board_type`: the grade scale the ids are on |
| `graded_climb_count` | Climbs that had a grade. Everything below covers only these |
| `min_difficulty`, `max_difficulty` | Easiest and hardest graded climb |
| `p10_difficulty`, `p90_difficulty` | 10th and 90th percentile (`percentile_disc`): the band cards show and the filter checks |
| `median_difficulty` | 50th percentile |
| `updated_at` | Last time a value moved |

Every value is a grade id, `ROUND(display_difficulty)`. That is the number the climb search's grade filter compares (`gradeValueSql`, upstream source), so a playlist band and a climb band mean the same thing. Boardsesh grades and personal grades are not used.

A climb's grade is `board_climb_stats.display_difficulty` at the `playlist_climbs` row's own angle. A row with a NULL angle (Aurora and Kilter circuit syncs) is graded at the climb's most-repeated angle, ties to the lower angle, skipping angles with no grade. Skipping those rows instead would leave most synced circuits with no band at all. A row with an angle that has no stats row stays ungraded; it never falls back. A row saved under a non-canonical alias uuid (a duplicate Kilter uuid; `addClimbToPlaylist` keeps the uuid it was sent) is resolved through `board_climb_aliases` to its canonical climb first, for both lookups, since `board_climb_stats` is keyed by the canonical uuid.

A playlist with no graded climb has no row. The grade filter leaves it out.

Every playlist gets a summary, private ones too. A summary tells a viewer nothing they could not count by opening the playlist, it is only returned attached to a playlist they can already see, and covering every playlist means making one public needs no recompute.

### Why not columns on `playlists`

`playlists` feeds the offline sync pull through `playlists_sync_cursor_idx` (`updated_at`, `id`). A grade that drifts under an upstream catalog sync would have to bump `updated_at` to be seen, and every device would re-pull a playlist whose name, climbs and colour never changed. See docs/operations/postgres-query-costs.md and docs/data/climb-popularity.md for the same rule.

## The layout summary

`playlist_layout_summaries` sits beside it, one row per playlist, written by the same functions in the same transaction (issue #8387). It answers one question for Discover: which layout is a playlist with no `layout_id` on?

| Column | Meaning |
|---|---|
| `board_type` | Copy of `playlists.board_type` |
| `layout_id` | The layout holding more than half of the playlist's catalog climbs |
| `layout_climb_count` | Climbs on that layout |
| `catalog_climb_count` | Climbs found in `board_climbs`, on any layout |
| `updated_at` | Last time a value moved |

A climb saved under an alias uuid counts on its canonical climb's layout. A climb missing from `board_climbs` is not counted at all. A playlist gets a row only when one layout holds MORE than half of its catalog climbs, so a circuit split evenly, spread over three layouts, empty, or made only of unknown climbs has no row.

Aurora and Kilter circuit syncs write `playlists.layout_id = NULL`: a circuit is a list of climbs, not a list for one layout. Discover used to read that NULL as every layout, so a Homewall climber saw circuits set on the Original. Measured in production (2026-12-05): of the public null-layout circuits that have climbs, about 94% have every catalog climb on one layout and about 6% span several; about 6% of them have no climbs at all.

### Why not set `playlists.layout_id`

- On the owner's own surfaces (`userPlaylists`, `allUserPlaylists`, `myPinnedPlaylists`, `playlistsForClimb(s)`, and the mobile add-to-playlist picker in apps already installed) a NULL layout means "an add target on every layout of the board". Writing a layout would take a circuit out of its owner's picker on their other walls.
- The same offline-sync rule as the grade band: a value on `playlists` has to bump `updated_at` to reach devices, and owner libraries are ordered by `COALESCE(last_accessed_at, updated_at)`.
- No production data write is needed. The daily job fills the table like any other refresh.

### Why not a query-time rule

Counting each null-layout circuit's climbs per layout on every Discover request is one `board_climbs` primary-key probe per climb. On the read-only replica (warm) that was 53,000 to 60,000 buffer hits and 250 to 800 ms per query, twice per page (count + rows), for about 12,000 to 14,000 climbs per board. Cold, each probe can be a page read (docs/operations/postgres-query-costs.md). The summary turns it into one primary-key join.

## Keeping it fresh

`refreshPlaylistGradeSummariesFor` and `refreshAllPlaylistGradeSummaries` (`packages/db/src/queries/playlists/grade-summaries.ts`) share one write: in one transaction, take each playlist's write lock, compute the summaries, upsert the ones whose values moved (`IS DISTINCT FROM` on every value column), and delete the rows of playlists in the set that no longer have a graded climb. A rerun over unchanged data writes nothing.

- **On a climb change.** `addClimbToPlaylist` (when it actually added the climb) and `removeClimbFromPlaylist` (when it actually removed one) recompute that one playlist after the write commits. A failure is logged and swallowed: the climb change stands, and the daily job repairs the row. Reordering does not change grades and does not recompute.
- **Daily.** The backend's `playlist-grade-summary-refresh` pg-boss job (`packages/backend/src/services/playlist-grade-summary-refresh.ts`) runs at 07:41 UTC, after the 06:00 `refresh-recommendations` run. It walks every playlist in id order, 50 per chunk, one transaction per chunk (each holds one advisory lock per playlist, so a chunk stays under `max_locks_per_transaction`). This catches grade drift from catalog syncs, and the writers of `playlist_climbs` that bypass the mutations: circuit syncs and climb deletions. The nightly `refresh-recommendations` run recomputes the band of each generated cohort playlist (Crowd Favorites, Hidden Gems, Fresh) itself, in the same transaction that swaps its climbs, so a rewrite normally commits its band with its climbs. The recompute runs in a savepoint: if it fails, the job logs a warning, keeps the new climbs, and this daily run repairs the band. The queue is `exclusive`, so one run is queued or running across all replicas. A run stops starting chunks after 25 minutes, under the queue's 30-minute expiry, and logs an error. There is no resume cursor: the next day's run starts again from the first playlist, so a pass that keeps hitting the budget never refreshes the playlists past where it stops. Each chunk reads every climb of its playlists: one primary-key probe of `board_climb_stats` per climb saved with an angle, and a scan of every angle of the climb for one saved without, so the pass is expected to take minutes; if that error shows up, add a cursor the way `board_climb_popularity_runs` keeps one.
- **Concurrent writers.** Every write (the mutations, the daily job, and the nightly cohort-playlist rewrite, which holds the lock until its climb swap commits) takes `pg_advisory_xact_lock(0x5047534c, playlist id)` for each playlist it touches, lowest id first, before it reads the climbs, and holds it until it commits. Two recomputes of one playlist therefore never interleave: the later one reads after the earlier one wrote. Adding or removing a climb does not take the lock, but the mutation's own recompute runs after that change commits and waits for the lock, so whichever writer goes last read the climbs as they stand. This covers a mutation racing another mutation (an older refresh can no longer overwrite a newer one) and the daily job racing a mutation (the job can no longer write back, or re-insert, a band computed before a removal). The regressions in `playlist-grade-summaries.test.ts` pause the older writer after its read while the newer mutation lands. A playlist deleted mid-chunk fails that chunk's insert on the foreign key, since deleting a playlist takes no lock; the chunk is redone once without it.
- **The first backfill.** The migration only creates the table. When the backend registers the job and finds either table empty, it also queues one run straight away. Once both tables hold a row nothing runs on boot. The backfill is the same chunked, budgeted job, never a statement inside the migration. Until it finishes, Discover shows null-layout circuits only when the request leaves the layout out.
- **Circuit syncs.** They write `playlist_climbs` without the mutations, so a newly synced or re-synced circuit reaches its layout at the next daily run, up to a day later. A climb a climber adds or removes in Boardsesh moves it at once.

## The read path

`discoverPlaylists` LEFT JOINs the table on its primary key, so the join never multiplies rows, and returns the row as `DiscoverablePlaylist.gradeSummary` (null without one). `searchPlaylists` reads the same row and joins (`discoverPlaylistBaseQuery`), so it returns the same `gradeSummary`; it does not filter on the band.

There is no index on `p10_difficulty` / `p90_difficulty`. The query is driven from public playlists (about 830 in production) and reaches each summary by its primary key, so the band test runs on rows already found; an index on the band columns would only help a plan that started from the summary table, which this one never does at this size.

With a `layoutId`, `discoverPlaylists` and `playlistCreators` keep a public playlist when `playlists.layout_id` is that layout, or when `playlists.layout_id` is NULL and its `playlist_layout_summaries.layout_id` is that layout (`playlistOnLayoutCondition`, LEFT JOINed on the primary key). Without a `layoutId` nothing changes. `searchPlaylists` applies the same rule to its `layoutId` filter and its `preferLayoutId` ranking. The owner's own lists keep the NULL-means-every-layout rule. The gym grade comparison's collection picker (`gymGradeCollectionOptions`) still uses it too.

`searchPlaylists` orders its matches by, first key first:

1. How well the name matches, ignoring case: the whole name, then the start of the name, then the start of a later word (after any character that is not a letter or digit, so "Morning crimps" and "TB2/Crimps" both start a word with "crimp"), then anywhere.
2. A list a climber made before a Boardsesh mix (`generated_recommendation IS NULL` first).
3. `preferLayoutId` (by the layout rule above), then the rest of `preferBoardType`, then every other board.
4. Saves: the "Saved by N" number the card shows (`playlistSaveCountSql`), the same one Discover's popular sort reads.
5. Climb count, then newest, then id, so pages never shuffle.

Its `generatedRecommendation` input keeps only Boardsesh mixes (`true`) or only climbers' lists (`false`), and `totalCount` counts the same rows; left out or null it keeps both, which is what older apps send. The search screen asks twice: climbers' lists for the results, and mixes with a small `limit` for the "Boardsesh mixes · N lists" row. Every `DiscoverablePlaylist` carries `generatedKind` and `generatedAngle`, read from the key on the row (`board:layout:size:angle:kind`, `parseGeneratedRecommendationKey`), so they cost no query; both are null for a climber's list. `discoverPlaylists` takes the same slug as `generatedKind` (`crowd-favorites`, `hidden-gems`, `fresh`; `GENERATED_RECOMMENDATION_KINDS`) and keeps only mixes of that kind with `split_part(generated_recommendation, ':', 5)`, so a search Browse tile never depends on the English name the job gives a list. Any other value, or a kind with `generatedRecommendation: false`, fails validation. The match test is still `LOWER(name) LIKE '%query%'` with no index: the ranking only orders rows that filter already found. On the DR standby with `jit = off` (as production runs), signed in, the ranked query took 73 to 132 ms for "a", "moon" and "crimp", within a few milliseconds of the unranked one. A save count LEFT JOINed as a pre-aggregated table instead of the correlated subquery flipped the grade-summary join to a nested loop and tripled "crimp", so the correlated form stays.

`discoverPlaylists` takes three more inputs:

- `minGrade` keeps a playlist whose `p10_difficulty >= minGrade`.
- `maxGrade` keeps a playlist whose `p90_difficulty <= maxGrade`. So one V10 does not keep a V3 list out of a V3–V5 search, and one warm-up does not let a hard list into it. An inverted band is a validation error.
- `followedOnly` keeps playlists whose owner the signed-in viewer follows (`user_follows`), resolved in the query. The client never sends the list. Signed out, the answer is an empty page, not an error.

Both bounds sit in the WHERE, before the size band's HAVING, so `totalCount` counts the same rows the pages show.

## Runbook

- **Recompute everything now:** `DELETE FROM playlist_grade_summaries;` (or `DELETE FROM playlist_layout_summaries;`) then restart one backend. Registration sees the empty table and queues a run. Cards show no band, or null-layout circuits leave their layout's Discover, until it finishes.
- **Turn the job off:** `DELETE FROM pgboss.schedule WHERE name = 'playlist-grade-summary-refresh';`. Every boot schedules it again, so to keep it off across restarts revert the registration in `packages/backend/src/index.ts`. Mutations keep their own rows fresh either way.
