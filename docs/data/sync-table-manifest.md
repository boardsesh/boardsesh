# Sync Table Manifest — the cross-package contract

This is the **single source of truth** binding four implementations together:

1. **Backend** sync-pull resolvers (`packages/backend`) — emit JSON documents whose keys
   are listed here, and deletion triggers that emit `record_id` strings encoded as listed here.
2. **Client SQLite DDL** (`packages/shared/offline-sync/src/db/schema.ts`) — column names + types + PKs match exactly.
3. **Client `table-config.ts`** (`packages/shared/offline-sync/src/sync/table-config.ts`) `primaryKeyColumns` — match the
   **Local PK** column order here.
4. **Board-snapshot export artifacts** (`packages/backend/src/scripts/export-board-snapshots.ts`) — the
   `board_climbs`/`board_climb_stats` columns baked into the nightly SQLite artifacts (see
   [`board-snapshots.md`](board-snapshots.md)). This one needs no manual upkeep: the export's DDL is derived
   from the shared client `MIGRATIONS`, and its SELECT column lists come from each table's `localColumns` in
   `table-config.ts` — the same source this manifest's **Local PK**/**Columns** entries below describe. A
   `localColumns` change here flows into the next artifact automatically. The one thing that does NOT
   auto-verify is row _shaping_ — that the export's Postgres → SQLite coercion actually matches the live
   resolver → client-upsert coercion byte-for-byte. That's enforced by
   `packages/backend/src/__tests__/snapshot-export-golden.test.ts`, which runs both paths against the same
   seeded rows and diffs the result; treat it as this manifest's enforcement for the snapshot artifact the
   same way this doc is the source of truth for the other three.

It exists because `pull-client.ts:upsertDocuments` does `INSERT OR REPLACE INTO <table> (<Object.keys(doc)>)`:
the resolver's JSON keys **are** the local column names. And `processDeletions` splits `record_id` on `:`
into `primaryKeyColumns`-many parts. So resolver output, local DDL, and table-config PKs must agree to the character.

One kind of field escapes that equivalence. `TableSyncConfig.transientColumns` lists keys a resolver emits on
purpose and the table deliberately does not store: the pull client skips them like any other unknown column, but
**without** reporting schema drift, and the committed page is handed to `onDocumentsPulled` first so the platform
can use the value before it is dropped. Exactly one exists today — `spray_walls.photo_url`, the presigned photo
URL described in that table's section below. Anything else a resolver emits that is not in a table's **Columns**
list is drift, and is reported as such.

## Casing & types

Schema changes must cover already-downloaded rows as well as DDL: when adding a reference-data field,
bump the table's `refreshRevision` and add the field to its cumulative `refreshColumns` list in
`table-config.ts` so old checkpoints cannot skip its backfill or certify an incomplete response.
See [snapshot compatibility and catalog refresh](board-snapshots.md#refreshing-fields-skipped-by-older-apps).
There are two documented exceptions, both on `board_climbs` and both reasoned in that table's section below:
`missing_hold_count`, which is NULL for every row that was already downloaded, and the two climb revision columns
(`revision_number`, `holds_revision_number`), where a row that is never re-delivered is a climb on revision 1.
The client tolerates additive columns from newer producers; tests enforce exact column/PK parity for the
current migration, configuration, resolver, and export contracts.

- **All JSON keys and SQLite columns are `snake_case`** (identical to Postgres column names). Resolvers must
  emit snake_case (raw SQL select or explicit mapping) — NOT drizzle's camelCase JS fields.
- SQLite types: `TEXT`, `INTEGER`, `REAL`. Booleans → `INTEGER` 0/1 (the upsert maps JS booleans). Timestamps → `TEXT`
  ISO-8601. Postgres arrays (`int[]`) → `TEXT` holding a JSON array (the upsert maps JS objects via `JSON.stringify`).
- GraphQL timestamps are `String!` (ISO-8601), **not** a `DateTime` scalar — the codebase has no `DateTime` scalar
  and every existing timestamp field is `String!`. Do not introduce one.

## Single-user local DB

The on-device SQLite holds **exactly one user's** data (wiped on logout — see account lifecycle in
`offline-sync-plan.md`). Therefore **local PKs omit the user-scoping column** (`user_id` / `follower_id`).
This is deliberate and load-bearing:

- It lets an **offline write** (which may not have the server's bigserial `id` or even the user id handy) dedupe
  against the later **synced row** via the natural key, using `INSERT OR REPLACE`.
- It dictates the **deletion `record_id` encoding** — the trigger must emit the _same_ natural key, NOT the
  server `id`. This **overrides** the illustrative `OLD.id::text` encodings in `offline-sync-plan.md` §"Per-table
  trigger functions". Where this manifest and that doc disagree on `record_id`, **this manifest wins**.

The server `id` bigserial is still synced as a plain (non-PK) column where it's useful, but never as the local PK.

## GraphQL contract

The implemented types live in
[`packages/shared-schema/src/schema/sync.ts`](../../packages/shared-schema/src/schema/sync.ts),
query arguments in
[`schema/queries.ts`](../../packages/shared-schema/src/schema/queries.ts), and
mutation inputs/fields in `packages/shared-schema/src/schema/`. Consult those
sources and the generated schema for exact wire shapes; this manifest does not
maintain a second SDL copy. In particular, snapshot audience/supplemental and
saved-climb document support must follow the current schema rather than the
original Phase 2 proposal.

### Composite cursor (every sync resolver)

```sql
WHERE <user/board scope>
  AND (updated_at, <seq>) > ($since_ts, $since_seq)
ORDER BY updated_at ASC, <seq> ASC
LIMIT $limit
```

`<seq>` is `id` (bigserial) for user tables, `sync_seq` (new bigserial) for
`board_climbs`/`board_climb_stats`/`board_climb_grades`. `board_climb_grades` uses `computed_at`
(not `updated_at`) as the cursor timestamp.
Returned `cursor.syncSeq` is that value **stringified**. First call: `cursor` is null → start from
`('1970-01-01T00:00:00.000Z', 0)` (a value the cursor validator accepts back — `'epoch'` would be rejected on replay).
`hasMore = (rows.length === limit)`. The cursor `updatedAt` is the last row's `updated_at` ISO string.

Every page additionally excludes rows younger than the **stability window**
(`updated_at < now() - 30s`, `SYNC_STABILITY_WINDOW_SECONDS`, tests set it to 0): `updated_at` is stamped at
transaction start, so a long write transaction can commit a row _behind_ an already-advanced cursor — skips are
permanent, a deferred row is just picked up next pull. Client-side, the pull applies **deletions first, then table
upserts**, and a tombstone only deletes local rows with `updated_at <= deletedAt` (resurrection guard) — together
these make server-side delete-then-recreate converge. Bulk board re-imports suppress the deletion triggers entirely
via `SET LOCAL boardsesh.suppress_sync_tombstones = 'on'` (see `clearBoardData`).

## Idempotency contract

- `saveTick(input)` and `createPlaylist(input)` gain **optional `uuid: ID`**. When the client supplies it:
  `INSERT ... ON CONFLICT (uuid) DO NOTHING`; if no row returned, `SELECT` the existing row by `uuid` and return it.
  (Preserves the original on replay.) When absent (existing web callers): generate `uuidv4()` as today. `uuid` is
  already a UNIQUE column on both `boardsesh_ticks` and `playlists`.
- `addFavorite`: `INSERT INTO user_favorites (...) ON CONFLICT (user_id, board_name, climb_uuid, angle) DO NOTHING`.
- `removeFavorite`: `DELETE FROM user_favorites WHERE user_id=$u AND board_name=$b AND climb_uuid=$c AND angle=$a`
  (deleting a nonexistent row is a no-op — idempotent). Both return `Boolean!` (`true`). Reuse `ToggleFavoriteInputSchema`'s
  field validation for the Zod schemas.

## Database schema and migration history

The initial sync backend migration is
[`0144_offline_sync_backend.sql`](../../packages/db/drizzle/0144_offline_sync_backend.sql),
with follow-ups including
[`0146_offline_sync_followups.sql`](../../packages/db/drizzle/0146_offline_sync_followups.sql).
Use the current Drizzle declarations in `packages/db/src/schema/` and the
checked-in migration journal for the complete schema; the original proposal's
suggested migration index and table-creation checklist are obsolete.

Keep cursor columns, update/deletion triggers and their natural-key encoding in
agreement with the per-table contract below. Client DDL and table configuration,
resolver document shape, and snapshot-export coercion must change together.
Generate future migrations through the repository's documented Drizzle workflow;
do not replay the old Phase 2 instructions or edit applied migrations.
The [database migration guide](../operations/db-migrations.md) describes the current process.

## Per-table specification

Legend — **Scope**: how the resolver filters rows. **Seq**: cursor 2nd component. **Del**: deletion `record_id` encoding
(segment count must equal Local PK length). **Hook**: is there an offline write hook today.

**Encoding invariant — no PK component may contain a `:`.** Composite deletion `record_id`s are colon-joined by the
triggers and colon-split by the client (`processDeletions`); a colon inside any component shifts the segment count and
the client skips the deletion (safe, but the tombstone is lost). This holds today because every composite-PK component
is a board type (enum), a UUID, an angle integer, a username, or a playlist uuid — none can contain `:`. Any NEW
composite-keyed sync table must keep this true (or version the encoding).

### `boardsesh_ticks` — `syncTicks` (user data)

`climb_uuid` resolves to the same canonical climb as the current opinion, even when the original
tick references a retired alias. The tick keeps its original `uuid` for edits, replay and deletion.
On the first upgrade, the device rewinds the tick and opinion checkpoints once to refresh existing
rows. A pending edit keeps its snapshot while the pull updates its canonical climb identity.

- Scope: `user_id = $userId`. Seq: `id`. updated_at: **exists**. Hook: **yes** (`saveTick`).
- Local PK: **`uuid`** (client-generated = idempotency key). table-config: `['uuid']` ✓ (already correct).
- Del: trigger emits `record_id = OLD.uuid` (1 segment).
- Columns (snake*case): `uuid` (PK), `user_id`, `board_type`, `climb_uuid`, `climb_revision` (schema v11), `mutation_group_uuid`, `angle`,
  `is_mirror`, `status`, `attempt_count`, `quality`, `difficulty`, `is_benchmark`, `comment`, `climbed_at`,
  `session_id`, `created_at`, `updated_at`.
- `mutation_group_uuid` identifies the visible tick allowed to edit or delete a group of Aurora copies.
  Each independent tick carries its own UUID. Older pulls lack this field, so local edits affect only the selected tick.
  (Skip aurora*\_/kilter\_\_ bookkeeping, `board_id`, `inferred_session_id`.) Index `(climb_uuid, board_type, angle)` for logbook reads.
- `climb_revision` is a nullable INTEGER: the climb revision the tick was logged against
  (#6023, [spray-walls.md](../product/spray-walls.md#climb-revisions-retired)). The server no longer stamps it, so it is
  NULL on every tick saved since. NULL means unknown. That is also
  every import, every tick older than the column, and locally also every tick this phone pulled before schema v11,
  whatever the server holds for it: a tick is only re-delivered when it changes, so those rows stay NULL.

### `board_climb_ratings` — `syncClimbOpinions` (user data)

Pull only the signed-in climber’s current votes, ordered by `(updated_at, id)`. The local key is
`(board_type, climb_uuid, angle)` within that account. The document contains `user_id`, `board_type`,
`climb_uuid`, `angle`, `quality`, `difficulty`, `rating_updated_at`, `difficulty_updated_at` and `updated_at`.

Each decision time applies to one field. An explicit withdrawal sends a null vote and its decision
time, even after the last tick disappears. SQLite stores the server row unchanged. The
`local_climb_opinions` view overlays the latest pending decision for each field in outbox order.
Acknowledgement or discard exposes the latest server values even after the cursor has passed them.

Both `syncClimbOpinions.updated_at` and `getMyClimbOpinion.updatedAt` carry the same server row
revision in UTC. Compare the full microseconds before replacing a cached row in either direction.
Provider detach and reattachment can change the visible votes without changing their decision times.
If an older server rejects the revision selection, retry that read without it and use the decision times.

Request the root `climbOpinionReadsEnabled` field alongside every page. When it is true, an empty page
means there are no new decisions. When false, ignore cached opinions. The server returns an empty
page with the incoming cursor unchanged. Older servers may reject either field. In that case use
the legacy tick fields and leave other sync tables running.

### `playlists` — `syncPlaylists` (user data)

- Scope: join `playlist_ownership po ON po.playlist_id = playlists.id AND po.user_id = $userId AND po.role='owner'`.
  Seq: `playlists.id`. updated_at: **exists**. Hook: no.
- Local PK: **`uuid`**. table-config: `['uuid']` ✓.
- Del: `record_id = OLD.uuid` (1 seg).
- Columns: `uuid` (PK), `board_type`, `layout_id`, `name`, `description`, `is_public`, `color`, `icon`,
  `created_at`, `updated_at`, `last_accessed_at`.

### `playlist_climbs` — `syncPlaylistClimbs` (user data)

- Scope: rows whose playlist is owned by `$userId` (join playlist_ownership). Seq: `playlist_climbs.id`.
  updated_at: **added by Phase 2**. Hook: no.
- Local PK: **`(playlist_uuid, climb_uuid)`**. table-config: `['playlist_uuid','climb_uuid']` ✓.
- Resolver must **emit `playlist_uuid`** (join `playlists` on `playlist_id`), NOT the bigint `playlist_id`.
- Del: trigger emits `record_id = <playlist_uuid>:<climb_uuid>` (2 segs) — trigger looks up `playlists.uuid` from
  `OLD.playlist_id`. (Overrides the doc's `OLD.id::text`.)
- Columns: `playlist_uuid`, `climb_uuid`, `angle`, `position`, `added_at`, `updated_at`.

### `user_favorites` — `syncFavorites` (user data)

- Scope: `user_id = $userId`. Seq: `id`. updated_at: **added by Phase 2**. Hook: **yes** (`addFavorite`/`removeFavorite`).
- Local PK: **`(board_name, climb_uuid, angle)`** — note the column is **`board_name`**, not `board_type`.
  table-config: change `['user_id','climb_uuid','angle']` → **`['board_name','climb_uuid','angle']`** (B8).
- Del: trigger emits `record_id = <board_name>:<climb_uuid>:<angle>` (3 segs). **Overrides** the doc's `OLD.id::text`.
- Columns: `board_name`, `climb_uuid`, `angle`, `user_id`, `created_at`, `updated_at`, `canonical_climb_uuid`.
- `climb_uuid` is the uuid the climber saved, which can be a duplicate's. Fold it on read, never in the row, or the
  tombstone misses it.
- `canonical_climb_uuid` is not a column on the server. It is the climb the server's lists show for the favorite, when
  that is another one, the uuid `syncTicks` sends for a tick on the same climb. Otherwise it is null. A duplicate linked
  after the pull does not move `updated_at`, so the phone keeps the old value until it pulls the table afresh
  ([climb-later.md](../product/climb-later.md#duplicates-of-a-climb)).
- `is_own_write` is a column only phones have. It marks a row no pull has confirmed: 1 for one this phone wrote, 2 for one that was there before the column.
- Offline hook: insert `(board_name, climb_uuid, angle, created_at, updated_at)` — **remove the synthetic `id` column**
  (B8). `user_id` may be NULL offline (filled on next sync).

### `user_climb_later` — `syncClimbLater` (user data, no longer pulled)

The store behind Climb later before it held the climber's favorites. Only test builds from before the change pull it. Nothing writes to it
any more, and the app has no table for it. Its shape: local PK `(board_type, climb_uuid)`, tombstones
`<board_type>:<climb_uuid>` (2 segs), columns `board_type`, `climb_uuid`, `angle`, `is_mirror`, `saved_at` (always three
decimals), `user_id`, `created_at`, `updated_at`, `canonical_climb_uuid`. See
[climb-later.md](../product/climb-later.md#older-apps).

### `user_follows` — `syncUserFollows` (user data)

- Scope: `follower_id = $userId`. Seq: `id`. updated_at: **added by Phase 2**. Hook: **yes** (`followUser`/`unfollowUser`).
- Local PK: **`(following_id)`**. table-config: change `['follower_id','followed_id']` → **`['following_id']`** (B8 —
  the column is `following_id`, and follower is always the local user).
- Del: `record_id = OLD.following_id` (1 seg).
- Columns: `following_id`, `follower_id`, `created_at`, `updated_at`.
- Offline hook: insert `(following_id, created_at, updated_at)` — remove synthetic `id`; DELETE `WHERE following_id = ?`.

### `setter_follows` — `syncSetterFollows` (user data)

- Scope: `follower_id = $userId`. Seq: `id`. updated_at: **added by Phase 2**. Hook: no.
- Local PK: **`(setter_username)`**. table-config: change `['user_id','setter_username']` → **`['setter_username']`**.
- Del: `record_id = OLD.setter_username` (1 seg — single segment, so no `:`-split ambiguity even if a name contained `:`).
- Columns: `setter_username`, `follower_id`, `created_at`, `updated_at`.

### `playlist_follows` — `syncPlaylistFollows` (user data)

- Scope: `follower_id = $userId`. Seq: `id`. updated_at: **added by Phase 2**. Hook: no.
- Local PK: **`(playlist_uuid)`**. table-config: change `['user_id','playlist_uuid']` → **`['playlist_uuid']`**.
- Del: `record_id = OLD.playlist_uuid` (1 seg).
- Columns: `playlist_uuid`, `follower_id`, `created_at`, `updated_at`.

### `board_climbs` — `syncClimbs(boardType, layoutId?, sizeId?)` (board data, per-board)

- Scope: `board_type = $boardType` [`AND layout_id = $layoutId` `AND compatible_size_ids @> ARRAY[$sizeId]` when given;
  `sizeId` ignored for moonboard], the climb's audience (`contentVisibilityCondition`) and the draft rule
  (`climbDraftVisibilityCondition`): spray drafts follow current wall access, including a matching `sprayWallUuid`
  capability; other drafts require `user_id = $viewer`, so ownerless non-spray drafts go to nobody. Unlisted climbs ship; the device's lists
  hide them. Seq: **`sync_seq`**. Hook: no.
- Local PK: **`uuid`**. table-config: `['uuid']` ✓.
- Del: trigger emits `record_id = OLD.uuid` (1 seg), `user_id = NULL` (reference data), except a draft with an owner
  on a non-spray board (`is_draft IS TRUE`), which gets `user_id = OLD.user_id`. Shared spray drafts use NULL like
  published spray climbs, so every cached reader can remove the deleted row (0283).
- Columns: `uuid` (PK), `board_type`, `layout_id`, `setter_id`, `setter_username`, `name`, `description`, `hsm`,
  `edge_left`, `edge_right`, `edge_bottom`, `edge_top`, `angle`, `frames_count`, `frames_pace`, `frames`,
  `controller_route_uuid` (nullable TEXT, schema v15), `is_boardsesh_authored` (nullable INTEGER, schema v15),
  `is_draft`, `is_listed`, `is_hidden` (schema v5, community-hidden flag), `created_at`, `published_at`, `user_id`, `required_set_ids` (JSON text),
  `compatible_size_ids` (JSON text), `characteristics` (JSON text, schema v2), `hold_fingerprint`,
  `missing_hold_count` (schema v7), `revision_number` and `holds_revision_number` (schema v11), `updated_at`,
  `sync_seq`.
- `controller_route_uuid` is the stable Quantum controller route identity, preserved in offline rows so
  an explicitly selected layer can light a saved climb without a network connection. Other board types
  leave it NULL. It raises the artifact schema requirement to v15; existing non-Quantum downloads need
  no re-crawl because they have no controller route identity to backfill. Exact signed geometry is cached
  separately in the device-only `quantum_geometry` table (schema v16), keyed by layout and size, and is
  excluded from transferable board snapshots.
- `is_boardsesh_authored` preserves app origin after account deletion. Quantum roster recovery accepts
  only explicit false with a NULL user ID; true or missing provenance is unknown, so a stable route UUID
  cannot certify mutable app geometry. No existing Quantum rows need backfill because this is its first release.
- `missing_hold_count` is a nullable INTEGER — how many of a climb's holds have since come off the wall, written when
  a hold-edit publish removes a hold the climb uses — and is
  spray-only in practice: it is NULL for every climb on the catalogue boards, because holds do not come off a
  Kilter. It carries the "N holds gone" row chip on a downloaded wall's list. A climb that lost a hold is listed
  online and off; only a climb a full reset retired leaves the default list, through `retired_by_reset` (schema
  v12), mirroring the server's `retiredByResetCondition`, so the phone answers the search instead of declining it.
- It was added **without** bumping `refreshRevision`, the exception noted in "Casing & types". A bump means every
  already-downloaded scope must re-crawl to backfill the field, which is every enabled Kilter and Tension
  catalogue — tens of thousands of rows each — replayed to fill in a column that is NULL on all of them. Spray
  scopes are new in this release, so no checkpoint predating the column can exist for one, and the reader's
  predicate is NULL-safe (`COALESCE(missing_hold_count, 0)`, the same "unknown reads as intact" rule the server's
  `holdIntegrityCondition` applies), so a row pulled before v7 reads as intact rather than as wrong. Both
  conditions a bump exists to protect are therefore already met.
- `revision_number` and `holds_revision_number` are the climb's current revision and the revision at which its
  holds last changed (#6023). On the server both are `NOT NULL DEFAULT 1`; on the device both are nullable
  INTEGERs, because a row pulled before schema v11 has never been told its revision. Since revision history was
  retired the server no longer moves either number, and `syncClimbs` keeps shipping the stored values. Migration
  0263 set both back to 1 on any climb whose `holds_revision_number` was above 1, so the only value the server
  holds for the holds revision is 1.
- They were also added **without** bumping `refreshRevision`. Only an edit (before the retirement) moved either
  number off 1, and an edit bumps the row's `sync_seq`, so every climb whose number is not 1 comes down the ordinary cursor.
  The 0263 reset bumps `sync_seq` the same way, so a phone that held an epoch above 1 is sent the 1. A row that is
  never re-delivered is a climb nobody has edited. Its local NULL costs nothing: the app never sends a tick's
  revision, and the server stores none. A bump would re-crawl every downloaded catalogue to write a 1 beside each
  climb.
- A local reader that STAMPS a tick must treat NULL as unknown, not as 1. A climb edited while the phone ran a
  bundle older than v11 was re-delivered to code that dropped the two fields, and it stays NULL until its next
  edit. `writeTickLocal` stamps the local tick row with `revision_number` as it is, NULL included; the app sends
  no `climbRevision`, and the server's row stores NULL.
- The local "sent" comparison is the one place NULL reads as 1, on both sides
  (`tickOnCurrentHoldsLocalSql`, `packages/mobile/src/db/queries/climb-revisions-local.ts`). A NULL
  `holds_revision_number` then lets every tick count, which is how the list behaved before the column. The cost is
  bounded to that same case: a climb whose holds moved while the phone ran a pre-v11 bundle keeps reading as sent
  on the device until the row is delivered again. A bare `>=` against NULL would instead read every climb on a
  pre-v11 download as never sent.
- LIVE: `syncEnabledBoards` holds `"boardType:layoutId:sizeId"` scope keys (My Boards → offline toggle), so a
  download is a fixed (type, layout, size) superset — all sets — that stays cacheable across users. Climb
  **search + detail** are **local-first**: whenever a scope is downloaded they read these tables
  (`search-climbs-local.ts` / `get-climb-local.ts`) even while online, for speed, with the background sync keeping
  them fresh. Default `syncEnabledBoards` is `[]` so nothing downloads until a board is enabled.

### `board_climb_stats` — `syncClimbStats(boardType, layoutId?, sizeId?)` (board data, per-board)

- Scope: `board_type = $boardType` [`AND EXISTS (board_climbs bc WHERE bc.uuid = climb_uuid AND bc.layout_id = $layoutId
AND bc.compatible_size_ids @> ARRAY[$sizeId])` when scoped — the stats table has no `layout_id`, so it correlates
  back to `board_climbs`, with fully-qualified cursor columns]. The same EXISTS carries the climb's audience and the
  draft rule: spray draft stats follow wall access; other draft stats go only to their owner. Seq: **`sync_seq`**. Hook: no.
- Local PK: **`(board_type, climb_uuid, angle)`** (B9). table-config: change `['climb_uuid','angle']` →
  **`['board_type','climb_uuid','angle']`**.
- Del: trigger emits `record_id = OLD.board_type:OLD.climb_uuid:OLD.angle` (3 segs) — matches the doc. `user_id = NULL`,
  except when the climb is a non-spray draft with an owner: the trigger looks the climb up (it still exists, since
  `deleteClimbDependentRows` runs first) and sets `user_id` to the setter, as `board_climbs` does (0280, #6150).
- Columns: `board_type`, `climb_uuid`, `angle`, `display_difficulty`, `benchmark_difficulty`, `ascensionist_count`,
  `difficulty_average`, `quality_average`, `fa_username`, `fa_at`, `updated_at`, `sync_seq`.
- Server-only (NOT pulled to devices): the provenance columns `upstream_synced_at` and `tick_graded_at` (#4798),
  the upstream/Boardsesh count and quality-blend splits. Devices read the materialized results
  (`ascensionist_count`, `quality_average`, `display_difficulty`); provenance only ever decides which server-side
  writer may touch a column, so shipping it would grow every stats row for nothing.

### `board_climb_grades` — `syncClimbGrades(boardType, layoutId?, sizeId?)` (board data, per-board)

- The nightly data-science Boardsesh grade (docs/data/boardsesh-grade.md). Scope: `board_type = $boardType`
  [`AND EXISTS (board_climbs bc WHERE bc.uuid = climb_uuid AND bc.layout_id = $layoutId AND
bc.compatible_size_ids @> ARRAY[$sizeId])` when scoped — the grades table has no `layout_id`, so it correlates
  back to `board_climbs`, identical to `board_climb_stats`, draft rule included]. Seq: **`sync_seq`**. **Cursor timestamp: `computed_at`**
  (this table has no `updated_at`). Hook: no.
- Local PK: **`(board_type, climb_uuid, angle)`**. table-config: `['board_type','climb_uuid','angle']`.
- Del: no deletion trigger today — grades are bulk-refreshed reference data (a full nightly recompute), not user
  writes. Because `localColumns` omits `updated_at`, the client's tombstone resurrection guard is a no-op for this
  table (a future grade tombstone would delete unconditionally — safe for reference data). If per-row grade
  deletions are ever added, encode `record_id = OLD.board_type:OLD.climb_uuid:OLD.angle` (3 segs), `user_id = NULL`.
- Columns: `board_type`, `climb_uuid`, `angle`, `local_grade` (REAL), `universal_grade` (REAL, NULL when
  unanchorable), `grade_low`, `grade_high` (REAL), `confidence` (TEXT tier), `ascensionist_count` (INTEGER snapshot),
  `computed_at` (ISO cursor timestamp), `sync_seq`. **`model_version`/`coeff_version`/`content_prior` are NOT synced**
  — the device only needs the surfaced grade + band.
- Local reads: the SQLite DDL adds this table in **migration v4** (a new-table CREATE, kept in migrations.ts like the
  v2 ALTER / v3 index, NOT in v1's SCHEMA_STATEMENTS). `search-climbs-local.ts` / `get-climb-local.ts` LEFT JOIN it on
  `(board_type, climb_uuid, angle)` and surface `boardsesh_difficulty = COALESCE(universal_grade, local_grade)` +
  `boardsesh_confidence`. The `boardseshGrade` / `boardseshGradesForAngles` GraphQL ops are served local-first from
  it (mobile `get-boardsesh-grade-local.ts` + the `offline-request.ts` registrations); those ops carry no
  layout/size, so they gate on the board TYPE being downloaded and treat a single-row miss as a network-retry.

### `spray_walls` — `syncSprayWalls(boardType, layoutId?, sizeId?)` (board data, per-board)

- The wall behind a spray board (issue #5448): its canonical frame, its published version, the holds alive at that
  version, that version's homography, and the private-bucket photo. Scope: the by-layout visibility rule — owner,
  gym member, or a PUBLIC wall — through the same `sprayLayoutIsReadable` gate `syncClimbs`, `syncClimbStats` and
  `syncClimbGrades` carry. Seq: **`spray_walls.id`** (the page selects it once, as `sync_seq`). Cursor timestamp:
  `updated_at`. Hook: no.
- **Unlisted is not an exemption on this key.** Unlisted means "reachable by uuid", and a layout id is not a uuid:
  it comes out of `spray_wall_catalog_id_seq`, so 1, 2, 3. Honouring unlisted here would let one authenticated
  account walk the sequence and collect a live presigned photograph of every unlisted home wall in the database.
  The uuid path that does honour unlisted is `sprayWall(uuid:)` / `sprayWallRenderData`, where the uuid itself is
  the capability. An unreadable, unscoped or non-spray request is an ordinary empty page — never an error and never
  a different shape — so nothing tells a caller which layout ids are private walls, and a page carries at most the
  one wall its scope key resolves to.
- Local PK: **`layout_id`**. table-config: `['layout_id']`.
- Revoked mirrors (#5490): an empty page for an explicitly requested scope with
  a local wall triggers `sprayWallByLayout(layoutId) { uuid }` confirmation. Only
  an explicit `null` permits retirement: empty deltas also represent unchanged
  walls, and cursor-free sync pages still exclude recently edited rows. At the
  successful cycle tail, a guarded transaction removes the entire downloaded
  spray scope and its markers, followed by stored-photo deletion through the
  existing deleted-row sink. Failures, cancellation and purge must not turn an
  unanswered request into absence. A failed or malformed confirmation fails the
  cycle, preserving downloads until a later successful cycle. Personal ticks and enabled-board settings
  survive so restored visibility can download the scope afresh.
- Del: migration `0228`. A wall is only ever SOFT-deleted (deleting the row would strand every climb set on it), so
  the trigger fires on `deleted_at` going NULL → NOT NULL and emits `record_id = OLD.layout_id::text` (1 seg) — the
  layout id, not the server bigserial, because `(board_type, layout_id)` is the only wall identity a phone can match
  a local row against. `user_id` is the wall's OWNER, not NULL: a NULL-scoped tombstone means "reference data, every
  client sees it", which is exactly what a private wall must never be. When the owner cannot be resolved the function
  warns and emits nothing rather than fall back to the global scope.
- Columns: `layout_id` (PK), `board_uuid`, `name` (read from the wall's `user_boards` row, where a wall's name,
  angle, visibility and gym all live), `reference_width`, `reference_height`, `current_version_number`, `photo_key`,
  `holds` (JSON text), `homography` (JSON text), `updated_at`, `sync_seq`.
- `holds` carries the holds alive at the published version (`aliveHolds`), fetched in a second round trip rather than
  re-expressed as a JSON aggregate in the page query: "which holds are on the wall right now" is a three-way range
  test over version status, and a second copy of it in SQL would be a second chance to draw holds that are not there.
  Hold edits land in a draft version and are invisible here until that draft publishes — and publishing bumps
  `spray_walls.updated_at`, so the cursor covers hold changes at the moment they become visible.
- **Transient: `photo_url`.** A 15-minute presigned URL over the PRIVATE bucket, emitted by the resolver, declared in
  `transientColumns`, and never stored. The pull client hands the committed page to `onDocumentsPulled`; the mobile
  sink fetches the bytes into a durable store under `Paths.document`, named after `photo_key`, and the URL is dropped.
  `photo_key` is the identity that survives — a stored signature would be stale, useless, and briefly live. Declaring
  it is not cosmetic: without it every pulled page would report schema drift for a column the resolver emits on
  purpose.
- Snapshots stay excluded. `SNAPSHOT_EXCLUDED_BOARD_TYPES` in `export-board-snapshots.ts` withholds `spray`, so no
  wall is ever baked into a nightly artifact and a manifest miss falls through to the paged crawl.
- Sign-out clears this table: `spray_walls` is the one entry in `USER_DATA_TABLES_TO_CLEAR` that is board reference
  data, and the photographs are wiped with it. See the spray-wall subsection of the auth-scoping contract in
  [`offline-reads.md`](offline-reads.md).

### `user_playlist_pins` — NOT synced

- No sync resolver (not among the 10). Gets `updated_at` in Phase 2 for consistency only. No local sync table needed.
  The mutation-queue pin/unpin handlers stay (queue-only); there is no offline pin UI.

---

## `:`-delimiter safety (I18)

Multi-segment `record_id`s only ever join columns whose value domains exclude `:`:
`board_name`∈{kilter,tension}, `angle`∈int, `climb_uuid`/`playlist_uuid`=uuids, `board_type`∈{kilter,tension}.
Single-segment encodings (`uuid`, `following_id`, `setter_username`, `playlist_uuid`) are never split. So
splitting on `:` with a fixed expected segment count is safe. `pull-client.ts` already guards mismatched counts.

## Exact saved-climb documents

`syncClimbDocuments(boardType, layoutId, climbUuid, sprayWallUuid?)` is an
additive authenticated read for the author's own climb or any spray
climb, draft or published, on a wall the viewer may read. It returns
one canonical `board_climbs` document and all matching `board_climb_stats`
documents from a repeatable-read primary snapshot. Its snake_case columns and
Postgres timestamp/sequence precision match ordinary pull documents.

The exact UUID, board type and layout must match. Authors can mirror their own
drafts; every spray row, including another setter's draft, must pass the existing wall
visibility rule. Non-spray drafts remain owner-only.
An explicitly supplied matching unlisted wall UUID grants that existing
capability; hidden/deleted/private/inaccessible rows return null.
This read bypasses the ordinary pull stability window for one saved UUID, and
returns no cursor or checkpoint. `viewerId` names the authenticated account
owning the local mirror; the document's `user_id` remains the original setter.
Clients must mirror both tables atomically and protect newer local rows against
older pull responses; mobile deployment of the consumer follows backend
deployment of this query.
