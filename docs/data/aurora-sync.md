# Aurora Sync

This document describes how Aurora board data (Kilter, Tension) is synced from the Aurora Climbing API to the Boardsesh database.

## Overview

The `@boardsesh/aurora-sync` package provides the shared sync implementation. It can run:

1. **CLI** - For local debugging and manual sync runs
2. **Daemon CLI on a VM** - `aurora-sync daemon` as a long-lived process: picks one user per cycle, syncs their per-user tables, then runs a board-wide shared sync using their fresh Aurora token. This is the production deployment.
3. **Backend / Vercel cron** - (Removed) Previously a `POST /sync-cron` backend handler and a `/api/internal/user-sync-cron` Vercel route; both removed in favour of the long-lived daemon. The shared-sync cooldown is persisted in Postgres, so deploys and overlapping daemon instances share the same per-board gate.

## Architecture

```
┌─────────────────┐     ┌─────────────────┐
│  aurora-sync    │────▶│   Postgres      │
│  daemon (VM)    │     │   (prod)        │
└─────────────────┘     └─────────────────┘
        │
        ▼
┌──────────────────┐
│   Aurora API     │
│  (Kilter/Tension)│
└──────────────────┘
```

## How Sync Works

### 1. Credential Retrieval

- Fetch all users with stored Aurora credentials from `aurora_credentials` table
- Decrypt username/password using `AURORA_CREDENTIALS_SECRET`

### 2. Authentication

- Login to Aurora API to get fresh session token
- Store encrypted token for future use

### 3. Incremental Sync

- Request data from Aurora `/sync` endpoint with last sync timestamps
- Aurora returns only data changed since last sync
- Uses `_complete` flag for pagination of large datasets. Aurora sends it on every
  page: `false` while more pages remain, `true` on the last one. The shared sync
  ends a pass only on an explicit `true`; a page without the flag is logged
  (`has no _complete flag`) and paging continues, capped at 100 pages. The user
  sync still reads a missing flag as complete.

### 4. Database Writes

- **Batched inserts** (100 rows per batch) for performance
- **Fresh pool per sync** to avoid Neon WebSocket timeouts
- **Dual-write** for certain tables:
  - `ascents` → `kilter_ascents` + `boardsesh_ticks`
  - `bids` → `kilter_bids` + `boardsesh_ticks`
  - `circuits` → `kilter_circuits` + `playlists` + `playlist_climbs`

Background workers commit each Aurora page in small transactions: up to 100
distinct log IDs or ordinary rows, or one circuit including its full playlist.
This releases the job locks between writes so its heartbeat can renew (#8001).
The standalone daemon retains one transaction per page. Workers save the page
checkpoint only after every write unit and stats flush succeeds; an interrupted
page replays from the old checkpoint without inserting duplicate sends. Stats
repair markers commit with their ticks and survive interruption.

All ascent tombstones run before the page's live ascents. Duplicate log IDs stay
together, and circuit UUIDs are normalized across the whole page before slicing,
preserving last-row-wins behavior and ownership checks. An individual circuit
still replaces its playlist atomically; an exceptionally large circuit remains a
possible heartbeat limit rather than being partially published.

Circuit playlist writes are arbitrated per `(board_type, circuit_uuid)` with a
transaction-scoped PostgreSQL advisory lock. After taking the lock, the daemon
reads the current owner edges and either refuses a foreign/ambiguous claim or
writes the playlist, sole-owner edge, and climb replacement in one transaction.
Circuit deltas are deduplicated with the last payload row winning, then sorted.
The transaction acquires that complete sorted lock set before any
`board_circuits` source upsert or playlist write. Claiming an orphan also
promotes an existing editor/viewer edge for the syncing user to `owner`.
The playlist upsert also retains its correlated ownership predicate as defence
in depth. If that predicate suppresses an upsert, the daemon re-reads owners,
counts the circuit as refused, and logs the exact owner state; an empty owner
state is treated as an invariant/concurrency warning and is never claimed
silently. After each successful cycle, a persistent ownership read records one
of `none`, `foreign`, or `ambiguous`; mobile and web show distinct localised
guidance for the two conflict states while continuing to understand the older
generic stored code.

Every daemon and legacy web circuit writer derives the same advisory-lock key
from the `boardsesh:aurora-circuit` namespace, board type, and circuit UUID.
PostgreSQL hashes that text to its 64-bit transaction lock; writers sort all
circuit UUIDs before acquiring the full lock set. Locks stay held across the
source-row upsert, ownership read, and playlist write, so overlapping batches
cannot deadlock by taking the same circuits in different orders.

The `aurora_credentials.sync_error` column keeps the detailed stored state:
`duplicate-board-account-link:circuits:foreign` or
`duplicate-board-account-link:circuits:ambiguous`. The REST credentials
response preserves the older `duplicate-board-account-link:circuits` value in
`syncError` for clients that predate this protocol and adds
`syncErrorReason: "foreign"` or `"ambiguous"` for current clients. A client
should localise only these recognised codes/reasons and render unrelated legacy
error text verbatim. This lets old and new app versions explain the same
playlist-only pause during a rolling deployment.

The arbitration integration job uses a fresh, pinned development-database
container. Its opt-in preparation script adds only the legacy playlist columns
and indexes absent from that image, plus the `user_deleted_upstream_playlists`
table from its generated migration (found by name, so a renumber cannot break
it) when the image predates it, verifies
their canonical definitions, and checks that the Drizzle migration ledger is
unchanged. This fixture setup is guarded to loopback PostgreSQL and is not a
production schema migration or a replacement for the migration journal.

#### Deleted circuits

A playlist the climber deletes in Boardsesh used to come back the next time
Aurora sent its circuit: when the circuit changed upstream, or on any full
re-sync (#7240). `deletePlaylist` now records the playlist's `aurora_id` in
`user_deleted_upstream_playlists` (per user, with the playlist's board) in the
same transaction as the delete. After taking its circuit locks, the circuits
case takes the same per-user lock `deletePlaylist` takes
(`acquireUpstreamPlaylistLock`), then reads the list and leaves those circuits
out of the owner lookup and the playlist write. The `board_circuits` source row
is still written, since it mirrors upstream. A deleted circuit is not a refusal:
it is not counted in `skipped` and never reaches `sync_error`. The
ownership-conflict state query (`getCircuitPlaylistOwnershipConflictState`)
leaves the climber's deleted circuits out too, so a second Boardsesh account
linked to the same Aurora account that claims one is not reported as a
duplicate link to the climber who deleted it.

The skip lasts until the climber unlinks that board's account, which clears the
list for that board (`deleteAuroraCredential`). The JSON import never reads the
list: importing a file is an explicit request for what is in it, and it keys its
playlists on its own `json-import-…` ids. Kilter follows the same rule; see
`docs/data/kilter-sync.md`, "Deleted circuits".

### Logbook writes (`ascents`/`bids`): timezone, claim, soft-delete

Live ascents and bids skip [entries deleted in Boardsesh](ascents-and-attempts.md#deleting-an-entry-from-a-connected-board)
before matching by ID or claiming a local entry. These IDs count as handled
for quarantine cleanup and cursor advancement. Upstream tombstones still
run first. Unlinking allows the IDs again when Aurora next sends them.
An incremental pull may have no reason to send an old entry again.

Both pull implementations (the daemon `packages/aurora-sync/src/sync/user-sync.ts`
and the web cron `packages/web/app/lib/data-sync/aurora/user-sync.ts`) route
`ascents`/`bids` through the shared `applyAuroraAscents` / `applyAuroraBids`
(`packages/aurora-sync/src/sync/apply-user-logbook.ts`):

- **Timezone-correct.** Aurora's naive `"YYYY-MM-DD HH:MM:SS"` is UTC; it is
  written through `normalizeTimestamp`, not `new Date(...)` (which V8 would parse
  as server-local and shift by the deployment offset). This makes a pulled ascent
  land on the same instant the JSON import wrote for the same climb.
- **Cross-source claim.** On an `aurora_id` miss, before inserting, the incoming
  ascent natural-key-matches the user's existing `json_import`/`native` rows
  (widened window + per-user offset inference) and, on a hit, stamps
  `aurora_id`/`aurora_type`/`aurora_synced_at` onto that row (keeping `origin`)
  instead of inserting a twin.
- **Soft-delete.** Aurora `is_listed=false` tombstones a deleted logbook entry:
  a pull-owned row is deleted; a claimed `native`/`json_import` row keeps the tick
  and just drops its aurora markers.
- **Edit-clobber guard.** A by-`aurora_id` re-sync skips a row edited locally
  since the last sync (`COALESCE(edited_at, updated_at) > aurora_synced_at`) and
  any no-op (unchanged payload). It reads `edited_at`, not `updated_at`, because
  a session regroup moves `updated_at` without being an edit; see
  [Edit time versus sync cursor](inferred-sessions.md#edit-time-versus-sync-cursor).
  The write-time SQL re-check, the claim, the JSON-import mirror heal and the
  twin rule (`aurora-twin-dedup.ts`) use the same expression (`tickEditedAt`).
- **Sessions.** After the page is written, in the same transaction, the ticks it
  inserted, moved or deleted are grouped into inferred sessions
  (`reconcileImportedTicks`, one call per run of climbing, never per tick). The
  JSON import does the same over the whole file in its write transaction. Both
  need `INFERRED_SESSIONS_ENABLED=true`, and a grouping failure is logged without
  losing the page. See [inferred-sessions.md](inferred-sessions.md#rollout).

### Tables Synced

#### Per-user tables

| Aurora Table | Local Table                        | Dual Write                 |
| ------------ | ---------------------------------- | -------------------------- |
| users        | kilter_users / tension_users       | -                          |
| walls        | kilter_walls / tension_walls       | -                          |
| ascents      | kilter_ascents / tension_ascents   | boardsesh_ticks            |
| bids         | kilter_bids / tension_bids         | boardsesh_ticks            |
| tags         | kilter_tags / tension_tags         | -                          |
| circuits     | kilter_circuits / tension_circuits | playlists, playlist_climbs |
| draft_climbs | kilter_climbs / tension_climbs     | -                          |

#### Shared (board-wide) tables

After every successful per-user sync, the daemon also runs a shared sync for that user's board, reusing the user's just-refreshed Aurora token. After the worker cutover the `aurora-shared-sync` job runs it instead, hourly per board, on a borrowed token (see "Worker families" below). This replaces the old Vercel `/api/internal/shared-sync/<board>` cron and the per-board `*_SYNC_TOKEN` env vars (`KILTER_SYNC_TOKEN`, `TENSION_SYNC_TOKEN`, `DECOY_SYNC_TOKEN`, `TOUCHSTONE_SYNC_TOKEN`, `GRASSHOPPER_SYNC_TOKEN`) — those env vars can be removed from the Vercel project settings.

| Aurora Table               | Local Table                        |
| -------------------------- | ---------------------------------- |
| products                   | board_products                     |
| sets                       | board_sets                         |
| product_sizes              | board_product_sizes                |
| holes                      | board_holes                        |
| layouts                    | board_layouts                      |
| placement_roles            | board_placement_roles              |
| leds                       | board_leds                         |
| placements                 | board_placements                   |
| product_sizes_layouts_sets | board_product_sizes_layouts_sets   |
| climbs                     | board_climbs (+ board_climb_holds) |
| climb_stats                | board_climb_stats (+ history)      |
| beta_links                 | board_beta_links                   |
| attempts                   | board_attempts                     |
| kits                       | board_kits                         |

When the climbs upsert sees previously-unseen UUIDs, the daemon also writes `new_climbs_synced` rows into the `notifications` table for each follower of the climb's setter (`setter_follows` and any linked `user_follows` accounts). They are written in the same transaction as the page that inserted the climbs (in a savepoint, so a failure is logged and the page still commits): a later run no longer sees those climbs as new, so notifications left for an end-of-run batch were lost whenever the run stopped first.

The board-wide pull is gated by a synthetic cursor in `board_shared_syncs`.
PostgreSQL writes the UTC marker and a fresh UUID atomically; each claim returns
that complete value as its ownership token, and completion updates use it as a
compare-and-set fence. Client clock skew and duplicate millisecond timestamps
cannot reuse an identity. If a stalled daemon finishes after another daemon has
reclaimed the board, the stale finisher cannot replace the newer marker.

The normal cooldown is one hour from the end of the run (configurable through
`sharedSyncCooldownMs`; the scheduled job claims with 50 minutes, measured from
the claim). Successful runs and permanent or unknown failures keep
that full cooldown. A canonical `AuroraRequestError` caused by a timeout,
network failure, rate limit, HTTP 429, or HTTP 500–599 retries after five minutes
or the configured full cooldown, whichever is shorter. Other 4xx responses,
invalid credentials, invalid responses, statusless HTTP failures, database
errors, and arbitrary throws keep the full cooldown. Location refresh failures
use the same classification because they are part of the board-wide run.

#### Public board locations

For non-Kilter Aurora boards, the shared sync also refreshes public gym/board locations through `GET /pins?gyms=1`. The location writer lives in `@boardsesh/location-sync`; it upserts a deterministic system-owned `gyms` row per source gym and one public, unowned `user_boards` row per board install. It does not delete gyms or boards that disappear upstream.

A human edit or deletion freezes that row by setting `sync_frozen_at`, so later source pulls cannot overwrite it. A global admin can release the freeze from `/admin/location-sync`; the action clears only the marker, requires a recorded reason, and writes `location_sync_unfreeze_audit`. It does not launch a sync. The next matching source pull may refresh or resurrect the row, while the separate gym-owner/approved-claim guard still prevents an upstream takeover of an owner-curated gym.

Run it directly with:

```bash
aurora-sync locations --board all
aurora-sync locations --board tension -v
```

The direct command supports the Aurora boards that still use Aurora's API for location pins: Tension, Decoy, So iLL, Touchstone, and Grasshopper. Kilter Grips locations are handled by `kilter-sync`, and MoonBoard locations are handled by `moonboard-sync`.

### `board_climb_stats`: multi-writer model

`ascensionist_count` is the materialized count derived from two owned columns,
each written by a single class of writer:

| Column                         | Owner                            | Updated by                                                                                                                                                                                                                                  |
| ------------------------------ | -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `upstream_ascensionist_count`  | The board's single upstream sync | Tension via the Aurora API sync (`upsertClimbStats`, this file's daemon); Kilter via the Kilter Grips catalog sync (`packages/kilter-sync`); MoonBoard via the app-catalog repeat count (`packages/db/scripts/import-moonboard-catalog.ts`) |
| `boardsesh_ascensionist_count` | Boardsesh `recomputeClimbStats`  | `packages/db/src/queries/climb-stats/recompute.ts` (shared by the backend resolver and the sync daemons) — distinct users with ≥1 flash/send tick at the key and **no upstream-represented tick** (`boardsesh_ticks.origin NOT IN ('native', 'comp')`) |
| `ascensionist_count`           | All writers, kept in lockstep    | recomputed as `COALESCE(upstream_ascensionist_count, 0) + COALESCE(boardsesh_ascensionist_count, 0)`                                                                                                                                        |

`upstream_ascensionist_count` is the board's single manufacturer/upstream count,
and every board has exactly one live upstream writer. The Aurora API sync takes
the incoming cursored value verbatim (Aurora only re-sends rows it changed, so
the value is current truth and legitimate decreases propagate; a NULL from
upstream preserves the stored count — "no data", not zero). The Kilter Grips
catalog sync still uses `GREATEST(existing, incoming)` between runs of its
`repair-stats` path, which overwrites it as an authoritative reconciliation to
the live Grips catalog (see kilter-sync.md). The Aurora API sync no longer
syncs the Kilter board (Kilter syncs only via Kilter Grips); it serves Tension
and the other direct-Aurora boards. Boardsesh ticks add on top of upstream. Migration 0141 folded the old
per-source `aurora_`/`kilter_` columns into this single `upstream_` column.

Provenance: `boardsesh_ticks.origin` (`native | aurora_pull | kilter_pull |
json_import`) records where a tick row was FIRST created — sync/import writers
stamp it at insert and never overwrite it on conflict. A user whose ticks at a
(climb, angle) were pulled/imported is already inside the upstream count and
contributes 0 to the Boardsesh term; a user with only native ticks counts, and
keeps counting after push-back (immediate-tally requirement). Every import
path (this daemon's user-sync, the web duplicate, kilter `applyLogs`,
json-import) bulk-recomputes affected keys after each batch. Upstream stats
writers also stamp `board_climb_stats.upstream_synced_at` whenever they write a
row (the tick recompute never touches it). Since the no-op guard below, the
Aurora sync and kilter-sync both skip rows whose values did not change, so the
stamp reads "last changed upstream", not "last pass".

The search hot path reads `ascensionist_count` through the covering index from
migration 0122 (`board_climb_stats_ascents_covering_v2_idx`), so it stays a regular column (not `GENERATED`) — every writer
must update it whenever they touch their own share.

#### Unchanged re-sends are not rewritten

Aurora's `climb_stats` cursor re-sends most of the table on every pass: in
September 2026 it offered about 765k rows a day against a 985k-row table. The
upsert used to rewrite every one of them, because its SET always moved
`upstream_synced_at` and `tick_graded_at`. That made it the second-largest WAL
writer on the primary (748 MB of WAL and 72k full-page images in 19.5 hours),
and the WAL is shipped to the DR standby and to backup storage.

`upsertClimbStats` now carries an `ON CONFLICT … WHERE` guard
(`climbStatsConflictWhere`). A re-sent row is written only when:

1. any SET column would change. The guard is built from the same entries as
   the SET (`climbStatsConflictSet`), so it compares every column the SET
   writes, including the computed ones: the upstream count policy, the total,
   the quality blend, `quality_normalized`, the FA pair. `tick_graded_at`'s
   entry is `NULL`, so a row carrying the tick-derived grade marker is always
   written and the marker is cleared, even when the grade already matches
   (#4798); or
2. `upstream_synced_at IS NULL`, a one-off per row.

`upstream_synced_at` is not in the guard. It still moves on every write, but an
unchanged row keeps its old stamp. Its only runtime reader is the push-back
absorption rule in the tick recompute (`kilter_synced_at < upstream_synced_at -
48h`). Only kilter-sync writes `kilter_synced_at`, on Kilter ticks, and this
daemon syncs every Aurora board except Kilter, so a frozen stamp here cannot
change a count. The #4798 grade rule reads marker presence, never the stamp.

No per-board "a pass ran" marker replaces the row stamp: nothing would read it.
Add one together with its first reader.

A skipped row is not free. `ON CONFLICT … WHERE` locks the conflicting row
before it evaluates the guard, and the lock writes one WAL record per re-sent
row, plus a full-page image the first time a page is touched after a
checkpoint. On a local PG15 test with 100k unchanged rows, the guarded upsert
wrote 13 MB of WAL (100k records, 934 full-page images); the unguarded one wrote
40 MB (401k records, 1,209 full-page images). Removing the remaining lock WAL
would need unchanged rows filtered out before the insert (a `NOT EXISTS`
prefilter or `MERGE … WHEN MATCHED AND`), which wrote no WAL in the same test.

`beta_links` and `climbs` use the same guard. Their SETs write only
`excluded.*` values and the listing/characteristics policy, so an identical
re-send is skipped.

**Reading the log line.** Every pass logs one line (numbers here are an example):

```
[SharedSync] tension climb_stats writes: received=41210 offered=41198 written=312 unchanged=40886
```

`received` is what Aurora sent, `offered` what reached the upsert (fully empty
new keys are dropped first), `written` the rows inserted or changed, and
`unchanged` the no-op re-sends the guard skipped. `written / offered` is the
fraction of the re-send that was real change. The same numbers come back on
`SharedSyncResult.climbStatsWrites`.

`fa_username` / `fa_at` follow a related but asymmetric rule. Aurora's upsert
writes them verbatim (including `null`, which is how Aurora signals an FA
correction). `recomputeClimbStats` only re-derives FA for
Boardsesh-originated climbs (`board_climbs.user_id IS NOT NULL`); on non-owned
(manufacturer) climbs it NEVER derives FA from ticks — any existing value is
preserved verbatim, and boards whose upstream supplies no FA (MoonBoard)
correctly stay `NULL`. Boardsesh-created climbs aren't synced from Aurora, so
the two paths can't collide.

`quality_average` follows the same Boardsesh-owned rule: Aurora's upsert
clobbers it on every sync from the much larger Aurora ascent population, so
`recomputeClimbStats` writes it only for Boardsesh-originated climbs (where
Aurora never syncs) and blends it everywhere else.

`difficulty_average` and `display_difficulty` follow a wider rule since #4798,
and `tick_graded_at` is the marker that makes it safe. The marker means **"the
`display_difficulty` stored on this row was written from Boardsesh ticks"**.
`recomputeClimbStats` writes the grade when the climb is Boardsesh-originated,
**or** when the row's grade is ours to write: the board is not MoonBoard **and**
either `display_difficulty IS NULL` (nothing to protect) or `tick_graded_at IS
NOT NULL`. It stamps `tick_graded_at = now() AT TIME ZONE 'UTC'` on every such
write and clears it when the last graded tick disappears. A graded row with
`tick_graded_at IS NULL` is always upstream's — prod carries 134k unstamped
graded Tension rows, so "no `upstream_synced_at`" cannot be read as "ours".

**Marker presence, never a timestamp comparison.** The rule is a partnership:
_an upstream writer that supplies a grade clears `tick_graded_at`; one that
supplies none leaves both the grade and the marker._ Asking instead whether
`tick_graded_at` was newer than `upstream_synced_at` looked equivalent and was
not — kilter-sync COALESCEs the grade but stamps `upstream_synced_at` on **every**
pass, so the first pass that shipped no grade left our grade in place with a
newer stamp, and that row could never again be updated by a tick or cleared by a
delete. `upstream_synced_at` records when upstream last touched the row, which is
a different question from who wrote the grade.

The explicit UTC on the stamp is a write convention, not part of the comparison:
`tick_graded_at` is a zoneless `timestamp` sitting beside `upstream_synced_at`,
which every upstream writer fills with a JS ISO string, so a bare `now()` would
store session-local wall time in a column everything else reads as UTC.

MoonBoard is fenced out of both non-owned legs. Ungraded MoonBoard catalog rows
are legitimate, and `packages/db/scripts/moonboard-grade-repair.ts` and
`repair-moonboard-8c-grades.ts` fill them from the Moon catalog under a
`display_difficulty IS NULL` guard; a tick-derived grade would make both skip the
row permanently. MoonBoard ticks can seed counts and ratings at any supported
angle, while catalog grades remain catalog-owned. Owned MoonBoard climbs still derive.

Each upstream writer sets the marker in the same statement that writes the grade:

| Writer                                                                | Grade on conflict                       | `tick_graded_at` on conflict                                       |
| --------------------------------------------------------------------- | --------------------------------------- | ------------------------------------------------------------------ |
| Aurora shared-sync (`packages/aurora-sync/src/sync/shared-sync.ts`)   | `excluded.display_difficulty`, verbatim | `NULL` — Aurora owns the row's grade now                            |
| kilter-sync catalog-sync + stats-repair (`kilterStatsGradeConflictSet`) | `COALESCE(excluded, existing)`          | `CASE WHEN excluded.display_difficulty IS NULL THEN existing ELSE NULL END` |
| Woods importer (`packages/db/scripts/import-woods-catalog.ts`)         | `COALESCE(excluded, existing)`          | same `CASE` as kilter-sync                                          |
| `import-aurora-board-unified.ts` (decoy, touchstone, grasshopper, So iLL) | clears the table, re-inserts         | n/a — a fresh row carries no marker                                 |
| MoonBoard importers + grade-repair scripts                            | catalog values                          | n/a — MoonBoard is fenced out of the derive rule entirely           |

`import-aurora-board-unified.ts` also gained an `upstream_synced_at` stamp it
never had; unrelated to the marker rule, but it was the one upstream writer whose
rows carried no freshness watermark at all.

Aurora clearing the marker unconditionally is deliberate, and covers the one
accepted edge: its upsert writes `display_difficulty = excluded.display_difficulty`
including `NULL`, which is Aurora saying "no grade here". That wipes a grade we
derived — and clears the marker with it, so the row reads plainly ungraded and
the next recompute re-derives it. There is never a state where the grade is gone
but the marker claims otherwise.

**Adding a writer that sets `display_difficulty`?** Two lines, not one. Stamp
`upstream_synced_at` (insert *and* conflict), and set `tick_graded_at` on
conflict to match how you treat the grade — `NULL` if you replace it
unconditionally, the mirroring `CASE` if you COALESCE it. Nothing else in the
system will notice if you forget; the symptom is a Boardsesh tick silently
overwriting your grade, or your grade freezing where no tick can reach it.

Aurora accepts a valid `display_difficulty` independently and
otherwise falls back to `difficulty_average`; the Boardsesh writer uses the
same guarded tick average for both columns.

Every Aurora difficulty field (average, display, and benchmark) is accepted
only when it is finite and greater than 1; an invalid or missing display value
falls back to a valid average. New zero-ascent stats payloads with no valid
difficulty, quality, or first-ascent data are skipped. The same empty payload
for an existing key is still applied authoritatively, clearing upstream-owned
fields without deleting the row or changing Boardsesh counts and quality votes.
Only a non-negative safe-integer `ascensionist_count` is authoritative; an
explicit numeric zero clears the stored upstream count, while an omitted, null,
negative, fractional, non-finite, or wrong-type value is preserved as `NULL` so
an existing count and its quality-blend weight survive the conflict update. The
new-row emptiness check alone treats that `NULL` as zero: a fully empty new row
is skipped, while a new row with other meaningful stats is inserted with a null
upstream count.

Tick-driven recomputation seeds a new stats row only when the climb exists and
the exact key has a non-detached flash/send tick. Tick existence gates INSERT
only: existing rows are always recomputed, so deleting or detaching the last
send clears Boardsesh-owned aggregates while retaining upstream data. Owned
climb averages accept difficulty values greater than 1 and quality values from
1 through 5; the latest-native quality-vote path uses the same 1–5 bounds.

Aurora reports `quality_average` on a 1–3 scale, but Kilter Grips / MoonBoard
use 1–5. Aurora's upsert normalises to 1–5 (`normalizeQualityTo5`, affine
`2q−1` — the same map as the per-tick `convertQuality`) so
`board_climb_stats.quality_average` is one scale across every board. The
one-time re-backfill of previously `×5/3`-scaled rows ships with the
star-scale repair (migration 0149; see kilter-sync.md).

The two providers deliberately handle sub-one positive noise differently:
Aurora clamps a value in `(0, 1)` to its valid one-star floor before converting
the 1–3 scale, while Kilter rejects it because Kilter's input is already on the
1–5 scale. Zero, negative, and non-finite values remain unrated on both paths.

Migration 0151 repaired only Aurora `difficulty_average = 0`; it did not cover
the `= 1` sentinel or `display_difficulty` / `benchmark_difficulty` sentinels.
Cursored shared syncs now overwrite those values with guarded fields as each row
returns, so the remaining production tail self-heals without a broad cleanup
write. Operators can quantify that lag with a read-only grouped count over those
three predicates before deciding whether a separate cleanup migration is worth
the write risk.

If you add a new writer to `board_climb_stats`, decide which side it owns and
recompute `ascensionist_count` in the same statement that updates that side.

## Worker families

Three worker families replace the daemon. Full contracts and the cutover:
[background-workers.md](../backend/background-workers.md#routine-provider-sync).

| Family | Role | What it does |
| --- | --- | --- |
| `aurora-user-sync` | `interactive-import` | One account, right after a climber links it and when they tap "Sync now" |
| `provider-routine-cycle` (`{ provider: 'aurora' }`) | `routine-provider` | Every 5 minutes: the daemon's one-credential cycle, up to 4 credentials a run |
| `aurora-shared-sync` (`{ board }`) | `routine-provider` | Hourly at :07 per board: the shared `/sync`, the history snapshot, gym locations and a wall-crawl slice |

The daemon stays the owner of routine syncs until the cutover sets
`SYNC_DAEMON_DISABLED=true` on the sync host. From then on `aurora-sync daemon`
logs one line and exits 0, and the families do its work. The two must never
both run: the daemon claim now skips accounts a worker holds a lease on
(`excludeLeased`), and the shared sync keeps the same `board_shared_syncs`
cooldown slot, but a double owner still doubles the provider traffic.

What changes in this package to make that possible. The daemon behaves as
before with one deliberate exception, the first bullet:

- Every page transaction, the daemon's included, now takes the user tick
  advisory lock (`acquireUserTickMutationLock`) before its first row lock. The
  daemon used to take it only on reaching the ascents table, after it had
  already locked `board_users`, `board_walls` and `board_climbs` rows. A
  worker's fenced batch takes the tick lock first, so a daemon and a job syncing
  the same just-linked account could each hold what the other waited for: a
  deadlock. One order for every writer removes it; the cost is that a page
  with no ascents also waits for the climber's own tick edits, for as long as
  one of those takes.
- The ascents and bids appliers take that lock through `lockUserTicksForImport`,
  which then stores when the brand's first imported tick landed
  (`user_logbook_imports.first_imported_at`) if it is not stored yet. A claim or
  an upstream edit rewrites `aurora_synced_at`, so the stamp comes before the
  first write; see [logbook-import-onboarding.md](../product/logbook-import-onboarding.md#when-the-first-imported-tick-landed).

- `SyncRunnerConfig` takes `db` (the worker's pool; the runner then opens none of
  its own and `close()` leaves it alone), `transaction` (a batch runner) and
  `signal`.
- `syncCredential(cred, { transaction, signal, skipSharedSync })` is the public
  one-credential path. It returns a `SyncOutcome` (`active` / `error` /
  `expired`, plus `transient`) and records a failure exactly as `syncNextUser`
  does, because `syncNextUser` now calls it. A fence refusal or an abort is
  rethrown instead of being recorded on the credential.
- `syncUserData(db, board, token, auroraUserId, userId, { tables, log,
  transaction, signal, deferStatsRecompute })` runs each Aurora page in one
  transaction through the batch runner and checks the signal between pages.
  Aurora HTTP happens between those transactions, never inside one; `signIn`,
  `userSync` and `sharedSync` combine the caller's signal with their 30 s
  timeout.
- With a batch runner the stats recompute leaves the page transaction
  (`deferStatsRecompute`, on by default when `transaction` is set): the
  ascents and bids appliers collect the `(climb, angle)` keys they wrote, and
  once the page commits they are recomputed in batches of at most 500 keys, one
  transaction each. A fenced batch holds the job's run-row lock and so blocks
  its heartbeat; this keeps every batch short. The keys are also written to
  `climb_stats_recompute_pending` inside the page transaction and deleted by the
  batch that recomputes them, so a worker that stops in between leaves them for
  the hourly `climb-stats-self-heal` to drain. The daemon passes no runner and
  keeps the inline recompute.
- A 429 from Aurora carries `Retry-After` into `AuroraRequestError.retryAfterMs`
  and the `SyncOutcome`; the routine cycle stores the end of the delay in
  `aurora_credentials.provider_retry_after_until`, takes back the backoff step
  the 429 was charged, and stops. The claim waits for the later of that time
  and the failure backoff, never their sum.
- `recordAuroraSyncFailure(db, cred, message)` is the failure bookkeeping on its
  own, for a failure a job sees and the runner does not (the routine cycle's
  per-credential `CYCLE_DEADLINE`).
- `syncableAuroraCredentialsFilter()` is exported so the job claims a named
  credential under exactly the daemon's eligibility.

A job-driven runner skips the shared sync (`skipSharedSync`); the
`aurora-shared-sync` job runs it on its own schedule through
`SyncRunner.runSharedSyncJob(board, { transaction, signal, cooldownMs })`:

1. borrow a token from the board's most recently successful `active`
   credential (`findSharedSyncDonorCredential`): its stored `aurora_token`,
   or a login with its password when none is stored or Aurora rejects it (401,
   403, or the 422 `invalid_credentials` Aurora returns for an expired
   session). Nothing is ever recorded against that credential;
2. claim the board's `__local_shared_sync__` slot with a 50-minute cooldown
   (the daemon uses 60) measured from the claim, so the next hourly tick finds
   it free however long this run takes;
3. `syncSharedData(db, board, token, log, { transaction, signal })`, which now
   takes the drizzle database (reads) and a batch runner (every page with
   its own setter notifications, the history snapshot and the
   required_set_ids heal), then
   the gym locations and one wall-crawl slice in batches of 25 gyms;
4. re-stamp the slot: on success or a permanent Aurora failure the full
   cooldown from the claim (the end-of-run marker is backdated by the run's
   length); five minutes from the end after a transient one or a database
   error, so the job's one retry can run. An abort or a lost lease cannot
   re-stamp (the fence refuses the write), so the claim carries the run id
   (`#run:<id>`) and that run's retry re-claims its own slot whatever its age.
   The Kilter catalog job claims the same way.

No donor is a logged `SHARED_SYNC_NO_DONOR` and a held slot a logged
`SHARED_SYNC_COOLDOWN`; both runs succeed without work.

## CLI Usage

### Installation

The CLI is available via the `@boardsesh/aurora-sync` package:

```bash
# From repo root
vp exec tsx packages/aurora-sync/src/cli/index.ts <command>

# Or from packages/backend, immediately after vp install (no build needed)
vp exec aurora-sync <command>
```

### Commands

```bash
# Sync all users with active credentials
aurora-sync all
aurora-sync all -v  # Verbose output

# Run the one-user daemon with Sydney quiet hours
aurora-sync daemon
aurora-sync daemon -v  # Verbose output

# Sync specific user
aurora-sync user <nextauth-user-id> -b kilter
aurora-sync user <nextauth-user-id> -b tension -v

# List stored credentials
aurora-sync list

# Refresh public gym and board locations from Aurora pins
aurora-sync locations --board all
aurora-sync locations --board tension -v
```

### Environment Variables

```bash
DATABASE_URL="postgresql://..."
AURORA_CREDENTIALS_SECRET="<encryption key>"
# Only on the sync host, once the worker families own routine syncs:
SYNC_DAEMON_DISABLED="true"
```

### Using 1Password CLI

`.env.1password` is already tracked for both sync packages
(`packages/aurora-sync/`, `packages/kilter-sync/`) — it holds `op://` references
only, never a secret:

```
DATABASE_URL="op://Boardsesh/DATABASE_URL/notesPlain"
AURORA_CREDENTIALS_SECRET="op://Boardsesh/Encryption key/password"
```

The `DATABASE_URL` item is the one the homelab sync daemons read
(`roles/boardsesh_sync/` in blackheathdc-ansible), so both paths point at the
same production connection string. The older `Postgres PROD` item is a Neon-era
leftover — it still resolves, but authenticates as the retired `default` role
and fails against Railway with `password authentication failed for user
'default'`.

Run with:

```bash
op run --env-file=packages/aurora-sync/.env.1password -- vp exec aurora-sync all -v
op run --env-file=packages/aurora-sync/.env.1password -- vp exec aurora-sync daemon -v
```

### Daemon Mode

- `aurora-sync daemon` runs forever and syncs exactly one user per cycle.
- The daemon picks the user with the oldest `lastSyncAt`, with `NULL` values first.
- Between cycles it waits a random `1` to `15` minutes.
- It does not sync between `10:00 PM` and `7:00 AM` in `Australia/Sydney`, but the process stays alive and checks again every minute.
- Aurora HTTP, timeout, network, and rate-limit failures are treated as transient and retried later without marking the credential as errored.
- The claim skips an account a background job holds a live lease on (`excludeLeased`), so a daemon and a worker never sync one credential at the same time.
- `SYNC_DAEMON_DISABLED=true` (the literal `true`, nothing else) makes the command log one line and exit 0 before it touches the lease or the pool. The ansible template `roles/boardsesh_sync/templates/sync.env.j2` sets it at the cutover, so the service goes idle without its unit being deleted. Its compose restart policy must not restart a clean exit (`on-failure`, not `always`/`unless-stopped`), or the container restarts in a loop that logs the line each time.

## Deployment (daemon CLI on a VM)

Run `aurora-sync daemon` as a long-lived process (systemd unit, a small VM, or a
Railway/Fly worker). It loops internally — there is no HTTP endpoint and no
`CRON_SECRET`; nothing fronts it. The per-board shared-sync cooldown lives in
Postgres and remains effective across daemon restarts and overlapping deploys.

### 1. Environment Variables

| Variable                    | Description                                          |
| --------------------------- | ---------------------------------------------------- |
| `DATABASE_URL`              | Postgres connection string                           |
| `AURORA_CREDENTIALS_SECRET` | Same key as the web app (for decrypting credentials) |
| `SYNC_DAEMON_DISABLED`      | `true` once the worker families own routine syncs: the daemon exits 0 |
| `DB_POOL_MAX`               | Optional. The daemon's Postgres pool size: 5 when unset, never below 2 or above 100 ([db-connectivity.md](../operations/db-connectivity.md), "Pool budgets and pg-boss timers") |

### 2. Run it

```bash
op run --env-file=packages/aurora-sync/.env.1password -- vp exec aurora-sync daemon
```

### 3. Monitoring

Check the process logs for sync output:

```
[Sync] Starting sync cron job...
[SyncRunner] Found 3 users with Aurora credentials to sync
[SyncRunner] ✓ Successfully synced user xxx for kilter
[SyncRunner] ✓ Successfully synced user xxx for tension
[Sync] Completed: 3/3 users synced successfully
```

## Performance Optimizations

### Batched Inserts

Instead of inserting rows one-by-one, we batch 100 rows per INSERT:

```sql
INSERT INTO kilter_ascents (uuid, climb_uuid, ...)
VALUES (...), (...), (...)
ON CONFLICT (uuid) DO UPDATE SET ...
```

### Fresh Pool Per Sync

Neon's serverless WebSocket connections can timeout on long operations. We create a fresh connection pool for each user sync and close it immediately after:

```typescript
const pool = createFreshPool();
try {
  await syncUserData(pool, ...);
} finally {
  await pool.end();
}
```

### HTTP Driver for Simple Queries

For simple SELECT/UPDATE queries that don't need transactions, we use Neon's HTTP driver which is more reliable:

```typescript
const db = createHttpDb();
await db.select().from(auroraCredentials)...
```

## Troubleshooting

### Connection Timeout Errors

```
Error: Connection terminated unexpectedly
```

- Usually caused by stale WebSocket connections
- The fresh pool pattern should prevent this
- If persists, check Neon dashboard for connection limits

### Decryption Errors

```
Failed to decrypt credentials
```

- Verify `AURORA_CREDENTIALS_SECRET` matches the key used to encrypt
- Check that the secret hasn't been rotated

### No Data Synced

- Check `aurora-sync list` to verify credentials exist
- Verify user has `syncStatus: active` or `error` (not `disabled`)
- Check Aurora API is accessible from the environment

### Skipped logbook rows (`logbook_sync_skips`)

Some upstream ascents/bids can't be written at all — a non-numeric `angle`, a
comment carrying a NUL byte, or anything else Postgres refuses. Rather than let
one of those abort the whole cross-table sync transaction and freeze the user's
logbook forever (#3871, the DB-execution-time sibling of #3520), the sync skips
the offending row and records it in `logbook_sync_skips` with its payload
intact, so the send is quarantined and replayable rather than silently dropped.

The table is **state, not a log**: a row is deleted the moment that `aurora_id`
syncs cleanly, so anything still in it is currently broken.

Who is affected, and why:

```sql
SELECT reason,
       count(*)                AS rows_skipped,
       count(DISTINCT user_id) AS users_affected,
       max(last_seen_at)       AS last_hit
  FROM logbook_sync_skips
 GROUP BY reason
 ORDER BY rows_skipped DESC;
```

Drill into one user (the payload is what you replay from):

```sql
SELECT aurora_type, aurora_id, reason, detail, seen_count, first_seen_at, payload
  FROM logbook_sync_skips
 WHERE user_id = '<user-id>' AND board_type = 'kilter'
 ORDER BY last_seen_at DESC;
```

Reason codes:

| `reason`            | What happened                                                              | Recovery                                                                       |
| ------------------- | -------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| `invalid_angle`     | `angle` isn't a storable integer. No honest default, so the row is dropped | Fix upstream (the row re-syncs on its next upstream edit), or replay `payload` |
| `invalid_identity`  | `climb_uuid` / `aurora_id` missing or carrying an unstorable byte          | Usually an upstream data bug; replay from `payload` once corrected             |
| `normalize_failed`  | The row threw during parsing (bad `climbed_at`/`created_at`) — see #3520   | Same as above                                                                  |
| `db_write_rejected` | Parsed and validated, but Postgres still refused it                        | Read `detail` for the Postgres error; usually needs a code fix                 |

A skipped row is **not** re-fetched automatically: Aurora's user sync is
incremental and the checkpoint advances past it (not advancing is the wedge this
fixes). It comes back when the user edits it upstream, when the watermark is
reset (`clearAuroraBoardData` drops `board_user_syncs`, so the next sync starts
from 1970), or via the JSON export import below, which ignores the watermark.

A rising `seen_count` on the same row means it keeps being re-delivered and
re-refused — worth a look at `detail`.

## JSON Export Import (Alternative to API Sync)

The old Aurora-operated Kilter app stopped working in March 2026. Climbers can import a JSON export from that app. Current Kilter and Tension accounts can link directly for ongoing sync. The [logbook guide](https://www.boardsesh.com/bring-your-logbook) covers both paths.

### How It Works

1. User downloads their data export from Aurora (a `.json` file)
2. In the Boardsesh app, open Connected apps and click **Import JSON** on the
   relevant board card. On the web, the same card appears on a profile page for
   a board with no data yet.
3. Select the export file — a preview shows the number of ascents, attempts, and circuits
4. Confirm — the server resolves climb names to UUIDs, maps grades, and imports the data

### Technical Details

- **Backend endpoint**: `POST /api/aurora-import` streams progress events for web and mobile
- **Implementation**: `packages/aurora-sync/src/sync/json-import.ts`
- **Preview parser**: `packages/shared-schema/src/aurora-import.ts`
- **Errors and limits**: "When an import fails" in [integrations.md](../integrations/integrations.md)
- **Web UI**: `packages/web/app/components/board-entity/board-credential-card.tsx`,
  rendered by `board-import-prompt.tsx` on `/profile/{id}`.
  Web has no board-accounts settings section any more (W-21, #4440) — full
  credential management is mobile-only.
- **Mobile UI**: `packages/mobile/src/components/integrations/BoardAccountsSection.tsx`

The mobile Aurora import opens its dialog before presenting the native file picker,
and starts the picker only after the dialog's `onShow`. The same dialog stays
visible while reading the file, previewing, importing, and reporting results.
This avoids presenting a new iOS modal while Files is still dismissing (#8099).
Read, JSON, and size errors stay inside the dialog with a **Choose another file**
action; board mismatch warnings stay beside the preview. The browser starts its
file chooser directly from the tap so it retains user activation.

Web and mobile credential management use backend REST endpoints instead of
Backend REST routes: `GET/POST/DELETE /api/aurora-credentials` for
credential state, `GET /api/aurora-credentials/unsynced` for pending local
changes, and the `/api/board-credentials/kilter/handoff` +
`/board-credentials/kilter/{start,callback}` OAuth handoff followed by
`POST /api/board-credentials/kilter/finalize` for Kilter.

### Key Differences from API Sync

|                  | API Sync                     | JSON Import                               |
| ---------------- | ---------------------------- | ----------------------------------------- |
| Data identifiers | Aurora UUIDs                 | Climb names (resolved to UUIDs)           |
| Grade format     | Numeric difficulty IDs       | Font grade strings ("6c")                 |
| Quality/stars    | 0-3 scale (internal)         | 1-5 scale (user-facing)                   |
| Dedup key        | Aurora UUID (`auroraId`)     | Deterministic hash (`json-import-{hash}`) |
| Trigger          | Automatic (cron every 15min) | Manual (user uploads file)                |

### Deduplication

- **Same file re-imported**: Deterministic `auroraId` based on `sha256(climbUuid:angle:climbedAt:type)` ensures `onConflictDoUpdate` handles idempotency.
- **Cross-source (API + JSON)**: Before inserting, existing ticks are fetched and matched by `(climbUuid, angle, climbedAt)` with normalized timestamps. Matching entries are skipped. When several climbs have the name of a log, the one that already has the log counts (see Climb Name Resolution).
- **One climb listed twice in the file**: A climb's id comes from the climber, board, layout, name and `created_at`, so both rows get the same id, and Postgres refuses an insert that has one id twice (#9205). `keepOneRowPerClimb` keeps one: a published row beats a draft, otherwise the later row stays. The other counts as skipped. Logs on the climb are not touched, since they find it by name. The kept row also overwrites what an earlier import saved when the file has a draft of the climb, so a saved draft becomes the published climb, unless the climber has published it in Boardsesh (next point). When the file only has the published row, a draft saved earlier stays as it is: the climber may have edited it in Boardsesh.
- **A climb published in Boardsesh since the last import**: The import leaves the row alone, whatever the file says about it: holds, name, description, angle, and whether it is a draft or listed (#9236). Other climbers may have logged it. The same goes for one that was hidden or unlisted afterwards. It counts as skipped, and the rest of the file comes in. `publishedInBoardsesh` (`packages/aurora-sync/src/sync/published-climbs.ts`) is a condition on both climb upserts, so publishing while an import runs is safe too. It reads `published_at`, which `updateClimb` sets. Migration 0074 also filled `published_at`, with `created_at`, for climbs an import had saved as published by then. Those don't count: nobody published them in Boardsesh. A climb that is still a draft follows the file.
- **One circuit listed twice in the file**: Each circuit is written on its own, so the second row updates the playlist the first one made. The climber sees one imported and one skipped.

Both keys are frozen, and neither includes mirror (#3521). The synthetic `auroraId` is persisted on every imported tick, so changing its inputs rewrites ids that existing rows already carry — which breaks the upsert path that in-place corrections run through, and is a migration, not a refactor. Adding mirror to the cross-source key alone is worse: two records differing only by orientation would then both pass dedup while still hashing to the same `auroraId`, and Postgres rejects two such rows in one `ON CONFLICT DO UPDATE` batch (`21000`), failing the chunk. The trade-off is that a mirrored and a non-mirrored log of the same climb at the same second collapse to one row.

Because the dedup skips rather than upserts, a re-import can't correct an existing row through the insert path. Corrections are explicit `UPDATE`s scoped to the user's own `json_import` rows and matched on the natural key — `healMislabeledJsonImportAttempts` (#3301, send mislabeled as an attempt) and `healJsonImportMirrorFlags` (#3521, orientation dropped). Both are in-place and never delete.

### Climb Name Resolution

Climb names are resolved via `board_climbs` table using a composite index on `(board_type, name)`. When multiple climbs share the same name (rare), listed public climbs are preferred first, then the importing user's own climbs, then unlisted Aurora catalog climbs. Within the same tier, the climb with the highest `ascensionist_count` is chosen.

That ranking only decides where a new log goes. It can change between two imports, because a climb gets sends, is published or gets another name. So a log that the climber already has stays on its climb (#9236). `pickClimb` (`packages/aurora-sync/src/sync/climbs-in-use.ts`) looks for a log of this climber with the same angle and time on every climb the name could mean, and takes that climb. It doesn't matter whether the log came from a file, the live pull or Boardsesh. If the climber changed its angle or time in Boardsesh, its `auroraId` still shows that an import put it there, also when the import saved an attempt as a send (#3301). The duplicate check, both repairs above and the counts work on that climb. A log also stays on a climb that somebody else has hidden or unlisted since, but new logs never go there. Somebody else's logs don't count. The climber's logs are read once per request, and only climbs with one of them are kept next to the ranked one, so a name that thousands of climbs share stays cheap.

Circuits follow the same rule. A repeat import replaces the climbs in the playlist, and a name that could mean a climb already in there keeps that climb. There are two exceptions. For a climb that somebody else has hidden or unlisted since, the ranking decides again. And a climb renamed in Boardsesh answers to two names, so when the circuit has both, it counts for the one it has in the file (`matchCircuit`), and the other name goes to another climb or counts as not found. When the name in the file already went to another climb, it counts for its name in Boardsesh. A new circuit goes by the ranking, also when the climber's logs are on another climb of that name.

An imported climb that the climber published in Boardsesh ranks like their unlisted ones (`ranksAsOwnDraft`), not as a listed public climb, and sends on either are not counted. So publishing doesn't change where new logs go. When two of them share a name, the lower id gets the new logs. A copy that an old import listed by mistake still ranks as a listed climb, by its sends, until an import unlists it. A published climb keeps its Boardsesh name, so the file may know it by another one. The ranking then uses the name in the file and ignores the one in Boardsesh: `findRenamedClimbs` works it out from the climb's id, which was made from the name in the file. A log that is already on the climb is found by either name. The same goes for a log on a draft that has another name in Boardsesh. A climb renamed in the Aurora app is a new climb to the import, because its id changes, and its logs come in again on the new climb. If it got the same new name in Boardsesh, the logs it has stay there and only new ones go to the new climb. Any other renamed climb, such as one the climber made in Boardsesh or one of somebody else, is not found by its old name, so a log with that name comes in again on another climb that has it.

Exact non-draft Aurora catalog matches remain importable even if the climb has since been delisted in Boardsesh. This keeps historical logbook data importable without making the delisted climb appear in public search.

Some Aurora exports replace emoji with literal `?` characters in climb names. After exact matching, the importer tries a narrow fallback for still-unresolved names containing `?`: it gathers candidates with an escaped `ILIKE` pattern, strips emoji from DB names, strips question marks from export names, and only accepts normalized exact matches. This recovers names such as `Friend Forever?` → `Friend Forever👭` without broad fuzzy matching. If a climb called `Friend Forever?` exists too, new logs go to that one, and logs that are already on `Friend Forever👭` stay there.

Unresolvable names (missing climbs, renamed climbs, typos) are returned to the user in the result dialog so they know which entries could not be imported.

## Migration from Vercel Cron

Complete — sync moved off the Vercel/backend cron to the `aurora-sync daemon` CLI.
The legacy `/api/internal/user-sync-cron` Vercel route and the `POST /sync-cron`
backend handler have been removed; the daemon on a VM is the sole sync path.

### Kilter sync rollout gate

While Kilter sync is in early access, the connect UI is gated client-side by the `kilter-oauth-linking` PostHog feature flag. The app's Connected apps screen only shows the Kilter sign-in card when the flag is on (or a Kilter account is already linked). Rolling the importer in or out is a PostHog toggle — no redeploy. The backend connect endpoints stay authenticated and rate-limited but no longer enforce a user allowlist.

## See also

- [`kilter-sync.md`](kilter-sync.md) — Sibling package for the Kilter Grips integration. Same `aurora_credentials` table, same daemon shape, completely different wire (Keycloak OAuth + PowerSync NDJSON + REST).
