# Ascents and Attempts

This document describes how Boardsesh models a user's interactions with a climb — the per-tick "I tried this" and "I sent this" records — across schema, write paths, read paths, Aurora sync, and stats aggregation. Read this before touching any code that creates, queries, or aggregates `boardsesh_ticks`.

## Table of Contents

1. [Mental Model](#mental-model)
2. [The Single Table: `boardsesh_ticks`](#the-single-table-boardsesh_ticks)
3. [Status Taxonomy](#status-taxonomy)
4. [`difficulty` Is Nullable — and That's Intentional](#difficulty-is-nullable--and-thats-intentional)
5. [Quality Is Nullable Too](#quality-is-nullable-too)
6. [Write Paths](#write-paths)
7. [Read Paths and the Consensus Fallback](#read-paths-and-the-consensus-fallback)
8. [Aurora Sync Mapping](#aurora-sync-mapping)
9. [Sessions](#sessions)
10. [Rules for Future Code](#rules-for-future-code)

---

## Mental Model

A **tick** is a single row in `boardsesh_ticks`. It records that a user did _something_ on a climb at a specific angle at a specific time. There are exactly three things a tick can represent:

- **flash** — user completed the climb on the first attempt
- **send** — user completed the climb after one or more failed attempts
- **attempt** — user tried and did _not_ complete the climb (a "bid")

A flash and a send are collectively "ascents". Attempts are "bids". The same user can log many ticks against the same climb at the same angle over time — ticks are not deduplicated; their natural key is `(uuid)` (a Boardsesh-generated UUID), with `aurora_id` as the cross-system anchor when the tick has been synced.

Everything about ascents is single-table: one PostgreSQL table (`boardsesh_ticks`), one TypeScript type (`BoardseshTick`), one GraphQL type (`Tick`).

The requested supported angle is authoritative when saving or editing a tick,
including MoonBoard. Canonicalizing a retired climb UUID must preserve that
angle even if the catalog climb retains a different legacy angle. Angle edits
move linked beta videos with the tick and recompute stats at both angles. A
MoonBoard send can seed counts and ratings at a new angle; its catalog grade
stays unset until a catalog writer supplies it.

---

## The Single Table: `boardsesh_ticks`

Schema lives at `packages/db/src/schema/app/ascents.ts`. Key fields:

| Field                       | Type                          | Purpose                                                                                                                      |
| --------------------------- | ----------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `uuid`                      | `text` (unique)               | Boardsesh-generated UUID, the stable identifier we expose externally                                                         |
| `user_id`                   | `text` → `users.id`           | Owner of this tick; cascades on user delete                                                                                  |
| `board_type`                | `text`                        | `'kilter'`, `'tension'`, or `'moonboard'`                                                                                    |
| `climb_uuid`                | `text`                        | References `board_climbs.uuid` (logically — there's intentionally no FK; see schema comments)                                |
| `angle`                     | `int`                         | Wall angle at climb time, in degrees                                                                                         |
| `is_mirror`                 | `bool`                        | Whether the user climbed the mirrored variant                                                                                |
| `status`                    | `tick_status` enum            | `'flash'` / `'send'` / `'attempt'`                                                                                           |
| `attempt_count`             | `int`                         | Number of attempts for this entry. **Always `1` for flash.** For sends and attempts, it's the count the user reported        |
| `quality`                   | `int?`                        | 1–5 user star rating. **Null for attempts**, optionally null for ascents                                                     |
| `difficulty`                | `int?`                        | User's personal grade override (a `difficulty_id`, not a name). **Null means "use the climb's consensus grade"** — see below |
| `is_benchmark`              | `bool`                        | Whether the user marked the climb as a benchmark                                                                             |
| `comment`                   | `text`                        | Free-form note                                                                                                               |
| `climbed_at`                | `timestamp`                   | When the climb happened (user-supplied, not server-time)                                                                     |
| `created_at` / `updated_at` | `timestamp`                   | Row audit                                                                                                                    |
| `session_id`                | `text?` → `board_sessions.id` | If logged inside an explicitly-created session                                                                               |
| `board_id`                  | `bigint?` → `user_boards.id`  | The physical board the tick was recorded on, when known                                                                      |
| `aurora_type`               | `aurora_table_type?` enum     | `'ascents'` / `'bids'`; null until synced to Aurora                                                                          |
| `aurora_id`                 | `text?`                       | Aurora's UUID once synced (uniquely indexed)                                                                                 |
| `aurora_synced_at`          | `timestamp?`                  | When the sync succeeded                                                                                                      |
| `aurora_sync_error`         | `text?`                       | Last sync error if a sync attempt failed                                                                                     |

The `tick_status` and `aurora_table_type` enums are defined alongside the table. Don't introduce new enum values without coordinating with the Aurora API mapping in `packages/aurora-sync/src/sync/user-sync.ts`.

---

## Status Taxonomy

```
                    completed?
                       │
              ┌────────┴────────┐
              │                 │
             yes                no
              │                 │
        attempt_count?      'attempt'
        ┌────┴────┐         (Aurora: bids)
        │         │
        1     >1
        │         │
     'flash'   'send'
            (Aurora: ascents)
```

Two write paths derive status differently:

- **QuickTickBar** (compact in-app tick bar — `packages/web/app/components/logbook/quick-tick-bar.tsx`) derives status from `(hasPriorHistory, attemptCount)`:
  - If `attemptCount === 1` _and_ the user has no prior logbook entry for this climb → `flash`
  - Otherwise an ascent → `send`
  - Explicit attempt button → `attempt`
- **LogAscentForm** (the full form — `packages/web/app/components/logbook/logascent-form.tsx`) uses the simpler `getAscentStatus(attempts) = attempts === 1 ? 'flash' : 'send'` plus an explicit `LogType` toggle for attempts.

These rules can diverge — keep them in mind when adding a new save UI. The status field is the source of truth; don't re-derive it on the read side.

> **Legacy heuristic:** `chart-data-builders.buildFlashRedpointBars` still falls back to `attempts === 1 ? flash : send` when `status` is null. That's only for very old pre-status rows; new code must set `status` explicitly.

---

## `difficulty` Is Nullable — and That's Intentional

`boardsesh_ticks.difficulty` is the user's _personal_ grade for this ascent. It is **not** the climb's consensus grade.

A user logging a tick may:

1. **Manually pick a grade** in the picker → `difficulty = the picked difficulty_id`
2. **Tap "tick" without opening the grade picker** → `difficulty = null`
3. **Log a `attempt`** → `difficulty = null` (by convention; attempts don't carry a grade)

Option 2 is the common case. `QuickTickBar` initializes `difficulty` state to `undefined` and only sets it if the user explicitly picks one. The consensus grade is offered as a _focus hint_ in the picker (`focusGradeId={consensusGradeId}`) but is intentionally **not** baked into the saved row. This keeps the stored data honest: `null` means "use whatever the current consensus is", so the tick's effective grade tracks the climb's consensus over time even if it gets re-graded later.

**Aurora imports are also allowed to be null.** `packages/aurora-sync/src/sync/user-sync.ts:176` does `item.difficulty ? Number(item.difficulty) : null` — if Aurora doesn't send a difficulty (e.g. some older rows), we store null and lean on the read-side fallback.

### The consequence: read paths must fall back to consensus

Any aggregation, display, or filter that touches grade **must** COALESCE `boardsesh_ticks.difficulty` with the climb's consensus difficulty from `board_climb_stats`. Otherwise ungraded ticks silently disappear from charts or fall outside grade-range filters.

The pattern (`packages/backend/src/graphql/resolvers/ticks/queries.ts`):

```ts
COALESCE(boardseshTicks.difficulty, consensusDifficultyExpr);
```

where `consensusDifficultyExpr = ROUND(boardClimbStats.displayDifficulty)`, defined in `packages/backend/src/graphql/resolvers/shared/sql-expressions.ts`. Reusing this expression in any new tick-aggregation query also keeps the `board_climb_stats` join shape consistent — it's joined on `(climbUuid, boardType, angle)` (its primary key, so the join doesn't multiply rows).

### `difficulty` and `effectiveDifficulty` — two separate GraphQL fields

The `Tick` GraphQL type exposes both:

- `difficulty: Int` — the **raw** stored value. NULL when the user didn't attach a personal override. Use this when you care about the user's intent (e.g. an "edit my grade" UI, or an Aurora sync write-back).
- `effectiveDifficulty: Int` — the COALESCE'd value. Use this for charts, leaderboards, filters, and any per-grade bucketing. Still nullable when neither the tick nor the climb has a grade yet.

Splitting them prevents an optimistic write (`useSaveTick` puts the raw user input on a temp row) from flickering when the server hydration comes back: optimistic and server `difficulty` agree (both null for ungraded), and `effectiveDifficulty` simply fills in once the server knows the consensus.

### Resolvers that fall back to consensus

| Resolver                                                      | Surface                                            | How                                                                                                                                                                      |
| ------------------------------------------------------------- | -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `userTicks` (`queries.ts:126`)                                | profile stats charts, hardest send/flash, V-points | LEFT JOIN `board_climb_stats`, expose both `difficulty` and `effectiveDifficulty`                                                                                        |
| `userProfileStats` (`queries.ts:773`)                         | per-layout grade buckets, layout %s                | Same JOIN, `groupBy(layoutId, COALESCE(...))`, plus a separate per-layout distinct sub-query so `distinctClimbCount` is correct when a climb appears in multiple buckets |
| `userAscentsFeed` (`queries.ts:176`)                          | activity feed                                      | `minDifficulty` / `maxDifficulty` filter on `COALESCE(...)` so ungraded ticks whose consensus is in range still appear                                                   |
| `followingLeaderboard.hardestGrade` (`social/boards.ts:1035`) | follow-leaderboard                                 | `MAX(COALESCE(...))` so ungraded sends still raise a user's hardest grade                                                                                                |

If neither the tick nor `board_climb_stats` has a difficulty (e.g. a brand-new unrated climb), the effective difficulty remains `null` and the row is excluded from grade buckets but still counts toward total ascent counts. That's the correct behavior — there's no way to bucket it.

---

## Quality Is Nullable Too

Same rules as difficulty, with one simplification: there's no community-wide "consensus star rating" to fall back to (`board_climb_stats.qualityAverage` exists but isn't used as a substitute for the user's rating). A null quality on an ascent simply means "user didn't rate this one". Attempts always have null quality by convention.

The one fallback is the climber's OWN synced rating: a Kilter tick carries no per-tick stars, but kilter-sync writes the climber's rating for that (climb, angle) to `board_climb_ratings`. Read paths expose `effectiveQuality = COALESCE(quality, rating)` (`effectiveQualityExpr`, joined through `boardClimbRatingsJoinCondition`, detached ratings excluded) and leave `quality` raw for edit flows. The logbook's minimum-stars filter (`AscentFeedInput.minQuality`) compares that same effective value through `effectiveQualityAtLeastCondition`, an EXISTS on the same match, so the count queries apply it without joining `board_climb_ratings`.

---

## Write Paths

There are exactly three production code paths that insert into `boardsesh_ticks`:

### 1. `saveTick` GraphQL mutation

`packages/backend/src/graphql/resolvers/ticks/mutations.ts:276`. Inserts one row.

- `difficulty: validatedInput.difficulty ?? null` — undefined → null
- `quality: validatedInput.quality ?? null`
- Aurora fields all set to `null`; they get populated later by the periodic sync daemon.
- Publishes `ascent.logged` event for the feed (only for `flash`/`send`, not `attempt`).
- If `videoUrl` was attached to a successful ascent, also inserts a
  `board_beta_links` row tied directly to the new tick via `tick_uuid` and to
  the resolved wall via `board_id` when one is known. Attempts ignore
  `videoUrl`.
- Beta-link inserts store a `video_identity` canonicalized from the platform
  media id when possible. That keeps one canonical beta row per video and one
  beta row per tick; a same-climb duplicate on `saveTick` skips only the beta
  side effect and still saves the tick.
- Recomputes the stats for the tick's key twice: `recomputeClimbStatsNow` runs
  inline before the mutation returns, so the climb's new grade and ascent count
  are already there when the client refetches, and
  `queueClimbStatsRecompute(boardType, climbUuid, angle)` then queues the
  debounced pass (2 s window,
  `packages/backend/src/graphql/resolvers/ticks/debounced-climb-stats-publisher.ts`)
  that coalesces a burst of ticks on the same key. Both run the same SQL and are
  idempotent.
- The recompute rewrites `board_climb_stats.boardsesh_ascensionist_count` and
  `quality_average` from the current ticks for that
  `(board_type, climb_uuid, angle)` triplet. It rewrites the grade columns —
  `difficulty_average`, `display_difficulty`, `tick_graded_at` — for
  Boardsesh-originated climbs, **plus** any non-MoonBoard key whose grade is
  absent or carries the `tick_graded_at` marker, meaning the stored grade was
  itself written from ticks (#4798). Provenance is the marker's presence, not
  any timestamp: an upstream writer that supplies a grade clears
  `tick_graded_at`; one that supplies none leaves both the grade and the marker.
  MoonBoard catalog rows are fenced out: two repair scripts fill their missing
  grades from the Moon catalog and only act on a `NULL`. That second
  case is what gets a Woods or Kilter climb ticked at a fresh angle to show up
  under a grade at all: without it the seeded row's `display_difficulty` stayed
  `NULL` forever. See [`aurora-sync.md`](aurora-sync.md) for the
  two-writer model that the recompute coordinates with.

The client reaches it through two hooks:

- `useSaveTick` (`packages/shared/board-react/src/use-save-tick.ts`) — low-level React Query mutation; optimistically updates the logbook cache. On mobile it writes the tick locally and queues it in the offline outbox first.
- `useTickSaver` (`packages/mobile/src/components/play-drawer/use-tick-saver.ts`) — the one path every mobile tick takes. It snapshots the board the tick lands on, applies the privacy choice and the flash-is-one-try clamp, fires Tick Logged, then nudges the Rogue gym timer and the rest timer. The Log ascent sheet (`useQuickTickForm`) saves through it. The outbox drainer replays a queued tick without it, so a late delivery never fires those side effects twice.

### 2. Aurora sync — ascents

`packages/aurora-sync/src/sync/user-sync.ts:162`. Bulk inserts (upserts on `aurora_id`) from Aurora's `ascents` table. Maps `attempt_id === 1 → flash`, else → `send`. Preserves Aurora's `difficulty` if present, otherwise null.

### 3. Aurora sync — bids

`packages/aurora-sync/src/sync/user-sync.ts:214`. Bulk inserts attempts. Status is hardcoded to `'attempt'`. Quality and difficulty are always null.

**No other code path may insert into `boardsesh_ticks`.** If you need to bulk-create ticks (a test, an import script), route through the same code or write a script in `packages/aurora-sync` that mirrors this shape.

### Physical board attribution

The climb's canonical catalogue identity is authoritative for physical-board
attribution. `saveTick` checks its board type, layout, measured compatible sizes,
and required hold sets before resolving a board UUID, presence ID, session board,
or owned configuration. Unknown climbs and mismatches still save, with no physical
board. Queue items already carry climb identity; they do not need a physical board ID.
The mobile logging form snapshots the active board and presence-bound wall it
opened with, and omits physical-board configuration when that wall cannot display
the climb. A spray climb still
sends its wall's uuid, the capability an unlisted wall's tick check asks for.

A tick leaves `sessionId` off only when its board is known to be in another building
(`resolveTickBoardContext` in `@boardsesh/play-view`), so it stays out of that
session's summary and workout log. A board model is board name + layout. The tick
keeps the session when its board is the active board's model or a wall the active
board's gym lists. Otherwise it needs evidence of where its board is, from two
sources: the spray wall's own record, and the climber's own and followed boards
(`myBoards`, its first page only: 20 boards, pinned and recently opened first, so a
board past it is no evidence either way). A record with a gym uuid is at that gym. A record with no gym is at no
gym only when the climber owns it, because the server hides other people's places.
A spray layout is one wall, so each of its records places the climb. A Kilter,
Tension or MoonBoard model is many boards: a record at this gym places one in the
room, but only the climber's own board somewhere else counts against it, and only
once the gym's listing has loaded. The tick leaves the session when the active
board's place is known and every record that places the model is somewhere else.
One record at this gym keeps it, and so do no records at all.

The gym's listing is never evidence against a wall. The server shows a gym's
unlisted and private walls to the gym's editors only, not even to the wall's own
owner, and most spray walls are unlisted, so a wall missing from it may be in the
same room. The listing counts as loaded only when it is the server's answer (not
the stand-in built from the climber's own boards) and holds the active board
itself; a board at no gym has no listing to wait for. While it loads, after a
failed fetch, or at a private gym (which answers with no boards), a catalogue model
keeps the session. Two boards at no gym may share a garage, so that pair keeps the
session too. One case is a guess: once the listing has loaded without a catalogue
model the climber owns elsewhere, the tick is taken to be on that board, even if
this gym has an unlisted or private one the listing hides. A model the climber has
no board of, or only follows at another gym, keeps the session.

The form keeps the active board it opened on, and judges each save against it with
whatever evidence has arrived by then. Once a render has placed the board in this
room, the form keeps the session even if a later refetch loses that evidence.
Changing the active board while the form is open does not move it.

The logbook editor's Board row offers None and compatible saved/recent boards.
`tickBoardOptions` is owner-only, filters before pagination, and returns the current
board separately so old incorrect associations remain visible. `UpdateTickInput.boardUuid`
has three meanings: omitted preserves attribution, null clears it, and a UUID
selects a visible compatible board. Selection does not change the climbed angle.
An incompatible explicit selection fails atomically.

Updates move the logical tick group, linked beta, and feed copies in one transaction,
then refresh statistics for both the old and new boards. Delayed ascent feed fanout
reads current attribution under the same user mutation lock. No historical records
are automatically repaired.

### Deleting an entry from a connected board

Deleting an entry removes it from Boardsesh. The original board app keeps its
copy. The delete confirmation explains this for Kilter, Tension, Decoy,
Touchstone, Grasshopper and So iLL. Cancelling or using Undo before the delete
runs leaves both copies intact.

For a connected account, `deleteTick` records each real log ID on the affected
rows in `user_deleted_upstream_ticks` in the same transaction as the delete.
The key includes the climber, board and provider. It covers attempts and
every ID behind a collapsed Aurora ascent, including provider links acquired
by a native or file-imported entry. Synthetic JSON IDs and unlinked entries
have no live log to suppress. The separate `sync_deletions` records tell offline
devices which local UUIDs to remove and can expire normally.

The importers check the IDs under the same per-user tick lock before matching
a log to a local tick. Editing a deleted log upstream cannot restore it.
Logging another lap with a new ID still works. Unlinking clears the list for
that board under the same lock, so reconnecting can import those entries again.
Account deletion cascades. Earlier local deletions have no retained source ID,
so a returned entry needs to be deleted once after rollout.

MoonBoard's one-time account import already keeps a receipt after a tick is
deleted. Deliberately importing an export file remains a separate action.

### Client logbook caches after edits and deletes

`useUpdateTick` and `useDeleteTick` reconcile the addressed tick UUID into both the
accumulated logbook and cached fetch batches before invalidating dependent reads (#6870).
Older in-flight logbook reads are cancelled first, so they cannot restore a stale row.
The write preserves each batch's original answer time: changing one tick does not make
unrelated climbs in that batch newer than their own cached answers. Coverage markers,
unrelated rows, and optimistic or queued saves stay intact; the additive merge rule remains.

Edits preserve fields the mutation did not return, including the climb UUID, mirror flag,
hold revision and social counts. A new personal star rating updates immediately. Clearing
personal stars clears their old display too; a fresh, non-invalidated `GetTicks` answer can
then supply the actual synced-rating fallback, but only if its raw quality agrees with the
cached row. An invalidated older batch cannot overwrite a newer fallback.

Reconciliation uses exact tick UUIDs, matching the online tick and ascent-feed readers'
shared duplicate filter. It does not infer alias groups. The separate offline reader can
choose a different representative UUID; reconciling that disagreement is outside this fix.

### Stats recompute on edits and deletes

`updateTick` and `deleteTick` (same `mutations.ts` file) don't insert new
ticks but they do change the answer to "how many distinct users sent this
climb at this angle, who was first, and — where the grade is ours to write —
what the average quality and difficulty are." `updateTick` recomputes inline
(`recomputeClimbStatsNow`) and then queues; both call
`queueClimbStatsRecompute` after their write commits, so a deleted ascent
correctly demotes `board_climb_stats.fa_*` to the next earliest sender (or
to `NULL` if no senders remain), a status edit from `attempt` → `send`
bumps the count, and a quality / difficulty edit (or delete-last-tick)
shifts `quality_average` / `difficulty_average` / `display_difficulty`
accordingly. The grade columns move on a Boardsesh-originated climb, and on
any non-MoonBoard key whose grade is absent or still carries the
`tick_graded_at` marker (#4798) — deleting the last graded tick there puts
`display_difficulty` and `tick_graded_at` back to `NULL`. `deleteTick` stays on
the debounced path only, so that clear lands about 2 s after the delete, not
inline; the climb keeps showing its old grade until then. If you add a new
mutation that touches ticks, queue a recompute too.

`updateTick` also accepts `angle` (added for issue #3770 — fixing a wrong
angle logged by mistake, e.g. an accidental log at the board's current angle
instead of the angle actually climbed). Angle is the third component of
`board_climb_stats`'s key `(board_type, climb_uuid, angle)`, so moving a
tick between angles moves it between two **independent** aggregation rows.
`recomputeClimbStats` fully re-derives one key from scratch by scanning
`boardsesh_ticks` at that key — it has no way to know a tick used to live at
a different key. `updateTick` therefore queues the recompute **twice** on an
angle change: once at the new angle (where the tick now lives) and once at
the old angle (which just lost a tick). Skipping the old-angle recompute
would leave that bucket's `ascensionist_count` / `quality_average`
permanently stale — there's no self-heal path for a tick that moved away
from a key, since the hourly self-heal job (see the `flashSendUpdatedAtIdx`
comment in `packages/db/src/schema/app/ascents.ts`) keys off ticks at their
_current_ angle.

---

## Read Paths and the Consensus Fallback

| Surface                                                       | Resolver / fetch                      | Joins `board_climb_stats`?                                                                                                   |
| ------------------------------------------------------------- | ------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| Profile stats (per-grade chart, hardest send/flash, V-points) | `userTicks` (`queries.ts:126`)        | ✅ uses consensus fallback                                                                                                   |
| Profile stats summary (layout %, grade buckets)               | `userProfileStats` (`queries.ts:773`) | ✅ uses consensus fallback                                                                                                   |
| Profile activity feed                                         | `userAscentsFeed` (`queries.ts:176`)  | ✅ joins `board_climb_stats` — exposes both `tick.difficulty` (raw) and `consensusDifficulty` (rounded) for the UI to choose |
| Logbook (`/you/logbook`)                                      | `userAscentsFeed` via React Query     | Inherits from feed resolver                                                                                                  |
| Climb pages (counters per-user)                               | various climb queries                 | n/a — they count rows, not grades                                                                                            |
| Percentile ranking                                            | `userClimbPercentile` (`queries.ts`)  | Doesn't need it — counts distinct climbs, not grade buckets                                                                  |

When you add a new chart, leaderboard, or stat that groups ticks by grade, follow the join-and-coalesce pattern. Don't query `boardsesh_ticks.difficulty` directly.

### Client-side filtering

Once the resolver provides the effective difficulty, client code (e.g. `packages/web/app/profile/[user_id]/utils/chart-data-builders.ts`) still includes a defensive `if (entry.difficulty === null) return` guard. That guard is intentional — it handles the case where neither the user nor the consensus has a grade (new climbs, no `board_climb_stats` row yet) — but it should rarely fire in practice. **Do not pre-filter in the resolver** to "save bytes": the client guard is the right place.

---

## Aurora Sync Mapping

```
Aurora `ascents` table  ───►  boardsesh_ticks.status ∈ {'flash','send'}
                              boardsesh_ticks.aurora_type = 'ascents'

Aurora `bids` table      ───►  boardsesh_ticks.status = 'attempt'
                              boardsesh_ticks.aurora_type = 'bids'
```

`aurora_id` is the cross-system anchor. It's unique (Postgres allows multiple nulls), so the periodic sync daemon can upsert without dup-key risk. Reverse direction (Boardsesh → Aurora) is the responsibility of a separate sync job that picks up rows with `aurora_id IS NULL` and posts them to Aurora. After success, `aurora_id`, `aurora_type`, and `aurora_synced_at` are written back to the row. See [`aurora-sync.md`](aurora-sync.md) for the full sync architecture.

---

## Sessions

Ticks only belong to a session when they were logged inside an explicitly-created `board_sessions` row via `session_id`. Solo ticks are not auto-grouped into sessions.

---

## Rules for Future Code

1. **Don't treat `tick.difficulty` as required.** If you see a non-null assertion, a Zod schema marking it required, or a `.filter(t => t.difficulty != null)` that's being used to _exclude_ ascents from a count, that's a bug.
2. **Don't pre-bake the consensus grade into the saved row.** The whole point of the nullable column is that it tracks consensus changes over time. If a user genuinely meant to override, they would have picked a grade.
3. **Always join `board_climb_stats` and COALESCE** when grouping ticks by grade. Reuse `consensusDifficultyExpr` from `packages/backend/src/graphql/resolvers/shared/sql-expressions.ts`.
4. **Status is the source of truth, not `attempt_count`.** New code must check `status === 'flash'` / `'send'` / `'attempt'`, not infer from attempt counts. The attempt-count heuristic in `buildFlashRedpointBars` is a legacy fallback for pre-status rows only.
5. **All inserts go through `saveTick` or the Aurora sync.** Don't write ad-hoc inserts elsewhere; you'll skip the `ascent.logged` event, beta-link attach, and the IndexedDB draft cleanup.
6. **Tick-specific beta links belong on `board_beta_links.tick_uuid`.** The legacy climb-level lookup still exists for old rows, but new successful tick attachments should carry `tick_uuid`, `board_id` when known, and `video_identity`. A tick can have at most one beta link, and a canonical video can belong to only one beta row.
7. **Aurora fields are owned by the sync daemon.** Don't set `aurora_id`, `aurora_type`, or `aurora_synced_at` from a write path other than the sync job.
8. **Attempts never carry a `quality` or `difficulty`.** If you add an "attempt with grade override" UX, document it here first — every aggregation in this doc assumes the convention.

If you change any of these invariants, update this document in the same PR.
