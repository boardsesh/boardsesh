# Offline sync architecture

Current fleet health and the automatic-download default decision are recorded in [Offline mode fleet health and default decision](offline-mode-health-2026-11-21.md), with reproducible production queries from 21 November 2026.

Offline data layer for the React Native mobile app. Uses `expo-sqlite` for the local database with a custom GraphQL mutation queue for offline writes.

Reference data downloads per board scope, on demand. A nightly CDN-hosted
SQLite snapshot warms each enabled `(boardType, layoutId)`; the app does not
bundle an all-boards reference database. See [board snapshots](board-snapshots.md)
for export, artifact format, bootstrap and operations.

> **Which surfaces read offline, and from where.** This document covers the sync engine — how rows get onto the phone. What decides whether a given screen renders from SQLite, from an allowlisted persisted query cache, or from an honest "no signal" state is a separate call, recorded in **[`offline-reads.md`](offline-reads.md)** along with the auth-scoping contract every local read has to satisfy.

> **Where the code lives.** The engine (mutation queue + drainer, pull client, checkpoints, table config, SQLite DDL/migrations) is the platform-free package **`@boardsesh/offline-sync`** (`packages/shared/offline-sync`). The mobile app binds its platform seams — expo-sqlite handle, NetInfo/AppState triggers, `onlineManager` connectivity, Sentry telemetry — in `packages/mobile/src/offline/offline-sync-adapter.ts`; mobile code calls `drainMutationQueue`/`startSyncScheduler`/`triggerSync`/`pullSync` via that adapter only, never from the package directly. Expo-specific pieces (DB lifecycle/`connection.ts`, local read queries, the sync-status store, hooks, the bridge component) stay in `packages/mobile`.

`pullSync` serializes concurrent callers per database handle, including direct
publication refreshes and scheduler pulls. Each caller awaits its own FIFO cycle;
its scope and purge token are captured before waiting. Scheduler event coalescing
remains separate: repeated events produce at most one queued scheduler follow-up.
Mutation draining writes the outbox and may overlap a direct pull; this gate
serializes pull cycles, not all sync activity.

The alternatives below explain the choice of `expo-sqlite` and a custom mutation outbox.

## Alternatives evaluated

### WatermelonDB — rejected

Reviewed by two Opus agents (30 general findings, 3 dealbreakers):

1. **Soft delete required.** WatermelonDB's sync protocol requires the server to report deleted record IDs. Adding `deleted_at` columns to 5 tables means modifying 120+ existing query sites and rebuilding unique indexes as partial indexes.
2. **Maintenance risk.** Single-maintainer project (Nozbe). Last release (v0.28) over a year ago. Known React Native New Architecture compatibility issues (GitHub #1851).
3. **Single global sync timestamp.** `synchronize()` uses one `lastPulledAt` for all tables. Per-board selective sync needs per-board timestamps.

### PowerSync self-hosted — rejected

Reviewed by two Opus agents (2 dealbreakers, 5 serious risks):

1. **Infrastructure cost.** Self-hosted PowerSync service + MongoDB = ~$70/mo on Railway.
2. **Composite PK incompatibility.** 15+ tables have composite or integer PKs. PowerSync requires a single text `id` column. Every Sync Rule and client query needs synthetic ID construction.
3. **Pre-warmed database is complex.** PowerSync's sync state uses Postgres LSN, not timestamps. No documented API to inject a pre-built database with correct sync metadata.
4. **Replication slot risk.** If PowerSync goes down, WAL accumulates in Postgres and can fill disk.
5. **MongoDB ops burden.** 3-node replica set management, initialization, backups, monitoring.

### RxDB + custom GraphQL sync — rejected

Reviewed by two Opus agents (1 dealbreaker, 4 serious risks):

1. **No JOINs.** RxDB is a document database that stores JSON blobs in SQLite rows. The core climb search query JOINs `board_climbs` with `board_climb_stats` — this is fundamentally relational. With RxDB, every search requires two collection queries + JavaScript-level merge and sort. Unacceptable for 200K+ climbs.
2. **Pre-warmed database complexity.** Building a valid RxDB SQLite requires running a full RxDB instance, inserting 500K+ documents through its API (4 SQLite writes per document for indexes). No public `setCheckpoint()` API to initialize replication state.
3. **Missing `updated_at` columns.** 8 of the syncable tables lack the `updated_at` column that sync pull queries depend on.
4. **`toggleFavorite` is a toggle, not idempotent.** Incompatible with sync push (a retry would invert the state).

### expo-sqlite + custom mutation queue — chosen

The original plan from the mobile app plan's Phase 5 (doc since retired). After evaluating all alternatives, it was the best fit for Boardsesh's data model, and it is what shipped.

**Why it won:**

| Concern             | expo-sqlite + mutation queue                                                                                                                        |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| Climb search        | Full SQL with JOINs, proper column indexes, < 100ms                                                                                                 |
| Infrastructure cost | $0 — client-only, uses existing GraphQL API                                                                                                         |
| Snapshot bootstrap  | Plain SQLite artifacts. No internal metadata, no LSN alignment, no RxDB format. Download, ATTACH, import scoped rows.                               |
| Backend changes     | Sync pull queries (listed in `sync-table-manifest.md`) + `sync_deletions` table + idempotent mutations                                              |
| Delete handling     | `sync_deletions` table + triggers. Existing queries untouched.                                                                                      |
| Maintenance risk    | `expo-sqlite` is a first-party Expo module. Guaranteed New Architecture support.                                                                    |
| Custom code         | Mutation queue and sync pull client in `@boardsesh/offline-sync`. Well-understood pattern.                                                          |

## Architecture

```
React Native App
  ├── On-demand board snapshots (CDN SQLite artifacts, per enabled board scope)
  ├── expo-sqlite manages the database
  ├── TanStack Query for reactive data + cache (staleTime: Infinity for local queries)
  ├── Mutation queue for offline writes
  └── Sync pull client for snapshot bootstrap + incremental updates
        │
        │ GraphQL mutations (push) + sync queries (pull)
        ▼
Hono Backend (minimal changes)
  ├── Existing mutations: saveTick (+ client UUID), createPlaylist (+ client UUID)
  ├── New mutations: addFavorite, removeFavorite
  ├── New sync pull queries: syncTicks, syncClimbs, syncClimbStats, etc.
  ├── New table: sync_deletions (tracks hard deletes for sync)
  └── Writes to Postgres
        │
        ▼
PostgreSQL (Railway, unchanged)
```

No additional services. No MongoDB. No replication slots. Sync happens directly between the mobile app and the existing GraphQL API.

## Snapshot bootstrap and schema compatibility

Enable a board to download its per-layout reference snapshot, then pull
incremental changes from that scope's snapshot watermark. A disabled board's
already downloaded rows remain available offline. Snapshot export DDL, local
SQLite migrations and the Postgres sync contract must evolve together; see
[board snapshots](board-snapshots.md) and the [sync table manifest](sync-table-manifest.md).

### Older JS on a newer database (the downgrade rule)

The migration runner only moves forward, and JS does not. Two routine events put an older bundle on a phone whose `boardsesh.db` a newer bundle already migrated:

- **A canary OTA is reverted.** The phones in the canary slice ran its migrations, then receive the previous update again.
- **A climber leaves the early-updates track.** Their database was migrated by early-update JS that the stable track has not reached yet.

Until this rule existed, `runMigrations` filtered `version > current`, found nothing to apply, and the older bundle then ran its queries, its sync and its outbox drainer against a schema it had never seen.

**What the guard does.** `readSchemaCompatibility` (`packages/shared/offline-sync/src/db/migrations.ts`) reads the stored `schema_version` and compares it with `LATEST_SCHEMA_VERSION`. It is read-only: it looks the table up in `sqlite_master` instead of creating it. `initializeDatabase` calls it first, before the WAL switch and before any DDL, and `runMigrations` checks again before its own first statement. A stored version above the bundle's is the outcome `newer`, not an error. On `newer`:

| What                                              | Behaviour                                                                                                                                                                                                                                                                |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| The file                                          | Untouched. No statement is run, the version is not re-stamped, nothing is deleted or rebuilt. A bundle that knows the schema opens it again as if nothing happened.                                                                                                        |
| `getDatabaseHandle()`                             | Stays `null`, and `isSchemaReady()` stays `false`. This is the existing "local DB unavailable" path, so every reader falls back to the network and offline surfaces show the usual "No signal" placard. No retry is scheduled: the answer cannot change until the JS does. |
| The outbox                                        | Not drained, not dropped, not dead-lettered. The scheduler and the drainer are gated on schema readiness, so they never start; a send logged in this state goes straight to the server, as it does whenever the handle is null. Queued sends wait in the file.            |
| `useOfflineDatabase()`                            | Returns a stand-in whose every method refuses with `SchemaNewerThanAppError` (`packages/mobile/src/db/refused-database.ts`). See below for why the null handle is not enough on its own.                                                                                  |
| Settings → General → Storage                      | Says "Offline storage is paused" and that downloads and waiting sends stay on the phone, instead of "Couldn't measure your downloads" with a Retry that cannot work.                                                                                                                |
| Update check                                      | `watchForSchemaDowngrade` (`packages/mobile/src/lib/schema-downgrade-recovery.ts`) runs `performOtaRecovery` once per process: check, then download a newer bundle if the server has one. It does not reload. The bundle launches on the next cold start, because nothing says it knows the stored schema and a restart mid-session for nothing is worse than waiting. |
| Sign-out                                          | The database wipe is skipped, as it is whenever the handle is null; the wall photographs are still deleted. The owner stamp (`assertLocalUserDataOwner`) clears the previous account's rows when a bundle that can open the file next signs in. **Known cost:** if a different account signs in first, that clear takes the first account's queued sends with it, with no drain attempt. The manual sign-out dialog says so in this state ("Stay signed in" / "Sign out anyway"); a forced sign-out (expired session) has no moment to ask. |

> **The update check can repeat, on purpose.** It downloads whatever is latest on the phone's branch without knowing whether that bundle supports the stored schema; the server does not say. A phone whose database is ahead of stable therefore runs one check per cold start, and may download each newly published bundle, until one that knows the schema is published. That is intended, and affordable only because the check never reloads: the cost is one background download, not a restart.

**Known limit: a forced sign-out has no dialog.** An expired session or a failed token refresh signs the climber out with no moment to ask, so the queued-sends cost in the Sign-out row can land there without the warning the manual sign-out gives.

**Why a refusing connection as well as a null handle.** `SQLiteProvider` hands its connection to every `useSQLiteContext()` consumer whatever the init chain decided, and several of those are not behind the schema-ready gate: the Sync-issues retry in Settings drains the outbox, Storage removes a board and vacuums, My Boards restores a download's retry budget. Against a database with missing tables those calls throw. Against a newer one the tables exist, so they would succeed. Routing them through `useOfflineDatabase()` and refusing there covers every such call, including ones added later. `reportError` drops every `SchemaNewerThanAppError` except the init chain's own, so each refused read does not file its own report. My Boards keeps its download toggle and "retry fast download" in place but disabled, under the same "Offline storage is paused" explanation Storage shows.

**How to count it.** One Sentry event per launch in the state: `source: offline-sync`, `kind: sqlite-schema-newer`, with `stored_schema_version` and `supported_schema_version` tags. It is deliberately not `kind: sqlite-init`, which is the lock-contention and corruption aggregate. The same report reaches xprem Observe against the OTA update id, which answers "which update put phones here". The update check reuses the existing `OTA Recovery Attempted` event with `source: schema-downgrade` and a `result` of `update-fetched`, `no-fix-available` or `failed`; no new event name.

**The rule for whoever writes a migration: expand first, contract a release later.** The guard is the backstop, and it costs the climber offline storage until the next update. The way not to need it is for every migration to leave a schema the previous stable bundle can still read:

- **Expand** in the release that needs the change: a new nullable column, a new table, an index. Older JS ignores what it does not know.
- **Contract** (drop a column or table, rename, tighten a constraint, rewrite rows into a shape old readers reject) only in a later release, once no bundle that reads the old shape can come back. With stable one to two days behind `main`, that means at least one stable release later.
- Bumping `LATEST_SCHEMA_VERSION` at all makes the previous bundle refuse the file, so a migration is never free of this cost. Batch schema changes, and do not ship one in an update that might be reverted for an unrelated reason.

CI enforces the statement, not the truth of it: `pr-test-plan` fails a PR that changes `packages/shared/offline-sync/src/db/migrations.ts` unless its description carries the ticked line from the PR template (`@boardsesh/pr-body`, `offline-migration.ts`; see `docs/qa/crowdsourced-qa.md`). `skip-qa-gate` does not waive it. Bot-authored PRs skip the whole `pr-test-plan` job, this rule included. That is safe as configured: Dependabot is set up for the `npm` ecosystem only (`.github/dependabot.yml`), so its PRs change `package.json` and lockfiles and cannot touch a source file. Revisit it if a bot that edits source is ever added.

## Climb search — full SQL with JOINs

The core advantage of expo-sqlite over every alternative evaluated:

```sql
SELECT c.uuid, c.name, c.setter_username, c.frames, c.frames_count,
       c.edge_left, c.edge_right, c.edge_bottom, c.edge_top,
       cs.display_difficulty, cs.quality_average, cs.ascensionist_count,
       cs.benchmark_difficulty, cs.fa_username
FROM board_climbs c
LEFT JOIN board_climb_stats cs ON c.uuid = cs.climb_uuid AND cs.angle = ?
WHERE c.board_type = ? AND c.is_listed = 1
  AND c.layout_id = ?
  AND (? IS NULL OR cs.display_difficulty BETWEEN ? AND ?)
ORDER BY cs.quality_average DESC NULLS LAST
LIMIT 50 OFFSET ?
```

This runs against proper SQLite columns with covering indexes — not JSON blob extraction. Target: < 100ms p95 on 200K climbs.

The pre-warmed database includes indexes matching the web app's query patterns:

```sql
CREATE INDEX idx_climbs_search ON board_climbs (board_type, layout_id, is_listed);
CREATE INDEX idx_stats_lookup ON board_climb_stats (board_type, climb_uuid, angle);
CREATE INDEX idx_stats_difficulty ON board_climb_stats (board_type, angle, display_difficulty);
```

## Mutation queue — offline writes

A FIFO queue for offline mutations. It covers queue infrastructure, per-entity handlers, error classification, retry limits, dead letter handling, TanStack Query cache invalidation, network/foreground listeners, and concurrent drain protection.

### Why an outbox, not dirty flags on the data tables

The obvious-seeming alternative — write only to the data tables and sync "unsynced" rows from them directly — was considered and doesn't survive contact with this design. Offline writes DO go to the data tables (optimistically, in the same SQLite transaction as the outbox insert, so the two can't diverge); the `pending_mutations` row is _replay state_ that a dirty-flag column cannot represent:

1. **Deletes.** An offline delete removes the data row — nothing remains to mark dirty. In-table tracking needs soft-delete/tombstone columns on every user table, which is exactly the WatermelonDB dealbreaker above.
2. **Pulls destroy in-table flags.** The pull client applies server rows with `INSERT OR REPLACE` (delete + re-insert), which would reset any client-only `dirty` column on every sync — and the manifest contract (resolver JSON keys == local columns) would need per-table carve-outs plus merge logic so pulls don't clobber unsynced edits.
3. **The server API is domain mutations, not row upserts.** The drainer replays ~18 distinct GraphQL mutations (`saveTick` vs `updateTick` vs `deleteTick`, `addFavorite`/`removeFavorite`, …). A dirty row can't say _which operation_ produced it; syncing row state directly means building a generic push protocol server-side — the rejected WatermelonDB/PowerSync shape.
4. **Retry/dead-letter bookkeeping** (`retry_count`, `last_error`, `status`, the dead-letter UI) lives on the outbox row instead of polluting every data table.
5. **Cross-table FIFO + cancellation.** The queue preserves user-action order across tables and lets an offline add→remove pair net out to zero server calls (the queued add is cancelled in-transaction).
6. **Queue-only entities.** `user_playlist_pins` has mutations but no local mirror table at all, and neither does `session_workouts` (#6903): the phone queues `recordSessionWorkout` with the whole workout at a new revision, after the session's ticks, and drops any lower-revision copy for the same session still waiting (docs/product/workout-stages.md, "The write path"). After an OTA rollback across that change, an older bundle throws `Unknown table` for such a row, which it classes as retryable: the row holds every write behind it, ticks included, for its 10 retries (about two drain cycles), then dead-letters into Sync issues; sign-out counts it as unsent until then.

   Save (#8387) queues `user_playlist_pins` rows with `via: 'save'` in the payload. The drainer sends `savePlaylist` / `unsavePlaylist` for a marked row and `pinPlaylist` / `unpinPlaylist` for an unmarked one, so rows an older bundle queued keep their pin mutations. The marker lives in the outbox payload JSON, not a column, so no SQLite migration and no downgrade line is needed. After an OTA rollback, an older bundle drains a marked row as a plain pin write: a save still lands (Save writes the same pin), but an unsave leaves any follow an older app wrote, so the playlist stays saved until the climber unsaves it again on a current bundle.

### How it works

1. User creates a tick offline → written to local SQLite immediately.
2. TanStack Query cache is invalidated (specific query keys per entity type) → UI updates instantly.
3. The mutation is added to a `pending_mutations` table in SQLite.
4. When online, the queue drainer processes mutations in order, calling GraphQL mutations.
5. Processed mutations are removed from the queue.
6. Failed mutations are retried up to `MAX_RETRY_COUNT` (10), then moved to dead letter state.

The drainer also exposes a renderer-neutral delivery notification after local
bookkeeping completes: `acknowledged` after the outbox row is deleted, or
`dead_letter` after a permanent failure. Tick-create notifications carry the
outbox idempotency key, which is the tick UUID. The mobile adapter fans these
events to `@boardsesh/board-react` so an offline first-send floor remains visible
until either a canonical climb-stat count reaches it or that exact tick's
post-ack primary repair succeeds, and is removed immediately on dead letter.
Repairs share the same 50-UUID batch coordinator as mount/reconnect catch-up;
an acknowledged token remains its own durable repair obligation if a delayed
repair is canceled during a board switch or its request fails. The next primary
read snapshots all exact acknowledged obligations immediately before dispatch,
and a successful response settles only that snapshot, never a later optimistic
tick on the same climb. Listener failures are isolated from the drain itself;
this seam does not change replay ordering or retry behavior.

### Mutation queue schema

```sql
CREATE TABLE pending_mutations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  table_name TEXT NOT NULL,
  operation TEXT NOT NULL,     -- 'create', 'update', 'delete'
  payload TEXT NOT NULL,       -- JSON payload for the mutation
  idempotency_key TEXT NOT NULL UNIQUE, -- client-generated UUID
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  retry_count INTEGER NOT NULL DEFAULT 0,
  max_retries INTEGER NOT NULL DEFAULT 10,
  last_error TEXT,
  status TEXT NOT NULL DEFAULT 'pending' -- 'pending', 'dead_letter'
);
```

### Queue drainer

```typescript
const MAX_RETRY_COUNT = 10;
let isDraining = false;

async function drainMutationQueue(db: SQLiteDatabase) {
  if (isDraining) return; // concurrent drain protection
  isDraining = true;

  try {
    const pending = await db.getAllAsync<PendingMutation>(
      `SELECT * FROM pending_mutations
       WHERE status = 'pending'
       ORDER BY created_at ASC LIMIT 10`,
    );

    for (const mutation of pending) {
      try {
        await processMutation(mutation);
        await db.runAsync('DELETE FROM pending_mutations WHERE id = ?', mutation.id);
      } catch (error) {
        if (isRetryable(error)) {
          const newRetryCount = mutation.retry_count + 1;
          if (newRetryCount >= MAX_RETRY_COUNT) {
            await db.runAsync(`UPDATE pending_mutations SET status = 'dead_letter', last_error = ? WHERE id = ?`, [
              error.message,
              mutation.id,
            ]);
          } else {
            await db.runAsync(`UPDATE pending_mutations SET retry_count = ?, last_error = ? WHERE id = ?`, [
              newRetryCount,
              error.message,
              mutation.id,
            ]);
          }
          break; // stop processing, retry later
        }
        // Non-retryable — a permanent server verdict on this request (400,
        // 409, 422). NOT 404: see the classifier note below.
        await db.runAsync(`UPDATE pending_mutations SET status = 'dead_letter', last_error = ? WHERE id = ?`, [
          error.message,
          mutation.id,
        ]);
      }
    }
  } finally {
    isDraining = false;
  }
}

function isRetryable(error: unknown): boolean {
  if (error instanceof NetworkError) return true;
  if (error instanceof GraphQLError) {
    const status = error.extensions?.status;
    if (status === 401) return true; // auth expired, will refresh and retry
    if (status >= 500) return true; // server error, transient
    return false; // 4xx validation, 409 conflict — non-retryable
  }
  return false;
}

async function processMutation(mutation: PendingMutation) {
  const payload = JSON.parse(mutation.payload);

  switch (mutation.table_name) {
    case 'boardsesh_ticks':
      if (mutation.operation === 'create') {
        await graphql('saveTick', { input: { uuid: mutation.idempotency_key, ...payload } });
      } else if (mutation.operation === 'update') {
        await graphql('updateTick', { uuid: payload.uuid, input: payload });
      } else if (mutation.operation === 'delete') {
        await graphql('deleteTick', { uuid: payload.uuid });
      }
      break;

    case 'user_favorites':
      if (mutation.operation === 'create') {
        await graphql('addFavorite', { input: payload });
      } else if (mutation.operation === 'delete') {
        await graphql('removeFavorite', { input: payload });
      }
      break;

    case 'playlists':
      if (mutation.operation === 'create') {
        await graphql('createPlaylist', { input: { uuid: mutation.idempotency_key, ...payload } });
      } else if (mutation.operation === 'update') {
        await graphql('updatePlaylist', { input: payload });
      } else if (mutation.operation === 'delete') {
        await graphql('deletePlaylist', { playlistUuid: payload.uuid });
      }
      break;

    case 'playlist_climbs':
      if (mutation.operation === 'create') {
        await graphql('addClimbToPlaylist', { input: payload });
      } else if (mutation.operation === 'delete') {
        await graphql('removeClimbFromPlaylist', { input: payload });
      }
      break;

    case 'user_follows':
      await graphql(mutation.operation === 'create' ? 'followUser' : 'unfollowUser', {
        input: { userId: payload.followingId },
      });
      break;

    case 'setter_follows':
      await graphql(mutation.operation === 'create' ? 'followSetter' : 'unfollowSetter', {
        input: { setterUsername: payload.setterUsername },
      });
      break;

    case 'playlist_follows':
      await graphql(mutation.operation === 'create' ? 'followPlaylist' : 'unfollowPlaylist', {
        input: { playlistUuid: payload.playlistUuid },
      });
      break;

    case 'user_playlist_pins':
      if (mutation.operation === 'create') {
        await graphql('pinPlaylist', { input: { playlistUuid: payload.playlistUuid } });
      } else if (mutation.operation === 'delete') {
        await graphql('unpinPlaylist', { input: { playlistUuid: payload.playlistUuid } });
      }
      break;
  }
}
```

The shipped drainer also checks, before it reads a single row, that the database's owner stamp names the account the requests will be filed under (`DrainOptions.getSignedInUserId`, required). If it does not, the drain sends nothing and touches nothing. See "Nothing is sent or pulled until the account owns the database" under Account lifecycle (#6824).

The shipped classifier
(`packages/shared/offline-sync/src/mutation-queue/error-classification.ts`) inverts that sketch's
last default. The sketch dead-letters anything it does not recognise; the real one **retries anything
it does not recognise**, and only `isPermanentRejection` blocks a replay — a resolved
400 / 403 / 405 / 409 / 410 / 413 / 415 / 422, or, on an HTTP 200, a `BAD_USER_INPUT` /
`GRAPHQL_VALIDATION_FAILED` / `BAD_REQUEST` / `FORBIDDEN` extension code. 404 is in neither set: this
client posts GraphQL to one endpoint and a GraphQL server reports not-found as HTTP 200 with an
`errors` array, so a 404 can only be an edge/proxy routing failure and joins 502/503/504 in
`isServerUnavailableError`. See "Drainer safety" below.

### Queue trigger points

| Trigger           | When                                    |
| ----------------- | --------------------------------------- |
| App foreground    | `AppState` listener, debounced          |
| After local write | Immediate attempt, then debounced retry |
| Network restored  | `NetInfo` listener                      |
| Pull-to-refresh   | User-initiated                          |

### Idempotency

Each mutation gets a client-generated UUID as an idempotency key. The backend's `saveTick` and `createPlaylist` accept this UUID and use `ON CONFLICT (uuid) DO NOTHING` for safe retry. Favorites use explicit `addFavorite`/`removeFavorite` (not `toggleFavorite`) so retries don't invert state. Follow/unfollow operations are naturally idempotent (follow when already following = no-op, unfollow when not following = no-op).

### Droppable input fields: one retry without a field an older backend does not know

The app updates over the air, so a queued write can reach a backend older than the app that wrote it: a rollback, or a deploy that has not finished. GraphQL rejects an input field it does not know (`Field "climbRevision" is not defined by type "SaveTickInput"`), that rejection is permanent, and the write would dead-letter. For a tick that is a lost send.

`processMutation` (`packages/shared/offline-sync/src/mutation-queue/handlers.ts`) handles this for the fields listed in `DROPPABLE_INPUT_FIELDS`, keyed by mutation name. Today that is `SaveTick: ['climbRevision']` (#6023).

- When a send fails with that unknown-field clause for a listed field the payload carries, the same mutation is sent **once** more without the field, with the same idempotency key. Any other failure, and a failure of the retry, is thrown as it came and the drainer classifies it as usual.
- The match is the literal clause `Field "<name>" is not defined`, not the field name. graphql-js prints the whole input object in these messages, so the name alone also appears in rejections about other fields (`graphqlErrorRejectsUnknownInputField`, `error-classification.ts`).
- The stored payload is never rewritten. The field is dropped from the variables of that one send only, so a later attempt against a newer backend sends it again.
- A mutation with no entry in the registry gets no retry.

A field belongs in the registry only when both are true: it is optional in the input type, and the server produces a correct write when it is absent. `climbRevision` qualifies because the server ignores it: a tick is stored the same with or without the field. A field whose absence changes what is written (a status, an angle, a board id) does not, and must stay a dead letter the climber can see.

### Dead letter handling

Mutations that exceed `MAX_RETRY_COUNT` or fail with non-retryable errors are moved to `status = 'dead_letter'`. The app shows a badge/indicator when dead-letter mutations exist. Users can view failed mutations and choose to retry or discard them. This prevents silent data loss — the user always knows if a tick didn't sync.

#### The one-time recovery of the #5295 dead letters (#5335)

Before the classifier fix above, two transport failures resolved as non-retryable and dead-lettered a queued send on attempt 0 of 10: whatwg-fetch's `Network request timed out`, and a Railway edge 404 whose body carried no GraphQL `errors` array. Roughly 17 climbers were left with a row holding a send they logged and believe is recorded. The fix stops new losses; it does not give those rows back, so recovery is its own decision — taken 2026-09-08 in favour of a one-time automatic requeue that the climber is told about.

It is schema migration **6**, and every property it needs falls out of being one:

- **Once per install** — the version stamp. No separate marker to keep, and no way to run it twice.
- **Interruption-safe** — its data step shares the migration's exclusive transaction, so a killed app rolls the rows and the stamp back together. A row is always `pending` or `dead_letter`, never a third thing.
- **Narrow** — `isRecoverableTransportDeadLetter` matches the RECORDED ERROR and nothing else. Not age, not table, not `retry_count`. The timeout is an equality match and the 404 an anchored `GraphQL Error (Code: 404)` prefix, because a graphql-request `ClientError` message embeds the whole request: a substring search would let a tick comment talk a 400 rejection into a replay. A row a server permanently rejected comes out untouched, which is what keeps this from being "revive everything".
- **Reuses the row transition** — `retryDeadLetter`, the same statement Settings → Sync issues → Retry has always used, so the automatic recovery cannot drift from the manual one.

It must land **with or after** the classifier fix. Revived rows meeting the old classifier would dead-letter again on the first hiccup.

**Telling the climber.** The migration leaves a `sync_meta` note (`dead-letter-recovery-notice`) holding how many sends it put back, and only when that is at least one — a fresh install owes nobody a notice. `SendRecoveryGate`, a launch gate mounted after `OnboardingGate` and `QaTesterGate`, delivers it once as a dismissable modal route, clearing the note before it navigates, and emits `Offline Send Recovery Shown { recoveredCount }`. That event is the only way the recovery is measurable in the field: the rows it moves stop being dead letters, so nothing else can count them afterwards. Until #5654 the gate never ran: its `ready` prop was frozen at `false` behind `DatabaseProvider`, so the note sat undelivered on every device that had one. It now reads readiness from `LaunchReadyProvider`, waits for the feature flags to resolve, and stands down under the `send-recovery-gate-kill` flag, which leaves the note owed rather than consuming it.

The copy says the sends are **on their way**, not that they were recovered. At the moment the notice shows, the requeued rows may still be in flight, and a climber told "3 sends recovered" who then finds one still pending has been lied to. "On their way" is true when it is shown and cannot be falsified by a later failure — and with default-retry a failure now leaves the row pending rather than dead-lettering it, so the promise holds.

The accepted cost: a climber who already re-logged a lost send by hand can end up with two ticks. The server-side `idempotency_key` limits duplicates but cannot eliminate this one, because a hand re-log is a genuinely different mutation. The notice is what makes that duplicate explicable rather than baffling.

## Sync pull — incremental updates

A pull client that fetches changes since the last sync checkpoint using a composite cursor to avoid timestamp collision bugs.

### Composite cursor — avoiding the bulk-update bug

Aurora sync bulk-updates thousands of `board_climb_stats` rows in a single transaction. They all get the same `NOW()` timestamp. If the sync pull used `WHERE updated_at > $since` alone, rows sharing a timestamp with the cursor boundary would be silently skipped.

The fix: use a composite cursor `(updated_at, id)` with row-value comparison:

```sql
WHERE (updated_at, id) > ($since_ts, $since_id)
ORDER BY updated_at ASC, id ASC
LIMIT 500
```

This guarantees no rows are skipped regardless of timestamp collisions. For tables with composite PKs (like `board_climb_stats`), a sequential `sync_seq` column (bigserial) is added as the cursor's second component instead of `id`.

### Pull queries

The sketch below shows the cursor pattern. It is not the full list: [`sync-table-manifest.md`](sync-table-manifest.md) also has `syncClimbGrades` and `syncSprayWalls`, and the per-board `layoutId` / `sizeId` arguments.

```graphql
type SyncCursor {
  updatedAt: DateTime!
  syncSeq: String! # stringified bigint for the sequential cursor component
}

type SyncResult {
  documents: [JSON!]!
  cursor: SyncCursor!
  hasMore: Boolean!
}

type Query {
  syncTicks(cursor: SyncCursorInput, limit: Int! = 500): SyncResult!
  syncPlaylists(cursor: SyncCursorInput, limit: Int! = 500): SyncResult!
  syncPlaylistClimbs(cursor: SyncCursorInput, limit: Int! = 500): SyncResult!
  syncFavorites(cursor: SyncCursorInput, limit: Int! = 500): SyncResult!
  syncUserFollows(cursor: SyncCursorInput, limit: Int! = 500): SyncResult!
  syncSetterFollows(cursor: SyncCursorInput, limit: Int! = 500): SyncResult!
  syncPlaylistFollows(cursor: SyncCursorInput, limit: Int! = 500): SyncResult!
  syncClimbs(boardType: String!, cursor: SyncCursorInput, limit: Int! = 500): SyncResult!
  syncClimbStats(boardType: String!, cursor: SyncCursorInput, limit: Int! = 500): SyncResult!
  syncDeletions(cursor: SyncCursorInput, limit: Int! = 500): SyncDeletionsResult!
}
```

Each resolver queries Postgres using the composite cursor:

```sql
-- syncTicks resolver
SELECT *, id AS sync_seq FROM boardsesh_ticks
WHERE user_id = $userId
  AND (updated_at, id) > ($since_ts, $since_seq)
ORDER BY updated_at ASC, id ASC
LIMIT $limit;

-- syncClimbStats resolver (uses sync_seq bigserial, not composite PK)
SELECT *, sync_seq FROM board_climb_stats
WHERE board_type = $boardType
  AND (updated_at, sync_seq) > ($since_ts, $since_seq)
ORDER BY updated_at ASC, sync_seq ASC
LIMIT $limit;
```

### Native offline capability

Offline mode is permanently enabled in native builds. It no longer waits for or reacts to the former
`offline-board-downloads`, `offline-snapshot-bootstrap-v2`, `offline-download-progress`,
`offline-download-task-api`, or `offline-download-background-session` PostHog flags. Removing that
asynchronous decision eliminates the cold-launch race where a fresh board started the 500-row crawl before
the snapshot source appeared. `OfflineEngineFlagSync` publishes the baked native state to the module-level
store used by the GraphQL interceptor; the Expo web platform fork publishes false and never exposes native
snapshot I/O.

The nightly snapshot source is present whenever `EXPO_PUBLIC_SNAPSHOT_BASE_URL` was configured in the
mobile build. Without that URL the engine safely uses paged sync, but production builds are expected to
provide it. Byte progress and the task downloader are part of the native capability: iOS uses the background
DownloadTask session, while Android uses its task-specific foreground client.

The local SQLite database, queue draining, downloaded-board reads, pending-sync UI, and local-first online
reads all follow the same baked native decision. Reading data already on disk remains available whenever a
network request cannot be served, including captive-portal/dead-upstream failures. Manual sign-out remains
an unconditional data-safety boundary and still offers its existing confirmation and bounded queue drain.

### Automatic downloads on mobile (#7989)

An incomplete board enabled by Settings, automatic adoption or an owned-wall
pin waits for a connected, unmetered network. An unknown connection also waits.
If the request ledger is missing, the separate record of a deliberate tap can
still admit the board. Explicit downloads and confirmed fast retries can use
mobile data. Completed boards, user data and outbox delivery keep syncing.

The scheduler checks before starting a layout or grades file and between pages.
A change of network can leave an existing transfer running. A file already
received can finish importing. My Boards shows “Waiting for Wi-Fi” on a pending
board, and an unmetered connection wakes the scheduler even without a disconnect.
NetInfo cannot identify every costly hotspot. Measure actual transfer bytes and
peak storage on both platforms using the [bulk validation plan](offline-bulk-validation.md)
before changing the default.

### Background hold: letting a download you started keep going

By default the engine stops when the app goes to the background. iOS suspends the process within seconds, and a
SQLite statement dispatched as that happens crashes in expo-sqlite (Sentry BOARDSESH-AN, #3755). The danger is
the suspension, not the background. While an OS task keeps the process running, a download can go on.

A **background hold** (`packages/shared/offline-sync/src/mutation-queue/background-guard.ts`) names the boards
that may. Mobile sets it with `holdDownloadsInBackground(boards)` and ends it with `releaseBackgroundHold()`
(`packages/mobile/src/offline/background-hold.ts`).

**One caller sets it:** `packages/mobile/src/lib/long-tasks/background/download-hold.ts`, and only with the
`long-tasks` flag on. The boards it holds are the downloads on the system's card, for as long as that card is there
and the app is away. [Long-running tasks](../mobile/long-running-tasks.md#board-downloads-and-the-syncs-hold) lists
every way in and out. With the flag off, or on a phone without such a card (before iOS 26 and before Android 14),
every download pauses in the background.

**Who may set one.** Only a download a person started, and only while the system task that keeps the process
alive is running for it. Never automatic sync, a refresh, or a board that downloads because a setting says so.

**When.** Set it before the app leaves the foreground if you can. With the app already in the background, set it
only once the system task is confirmed running: it lets a cycle that was tearing down carry on, and with no task
behind it that is the suspension crash again. `trackAppAway` gives the order: listeners of `onAppAway` hear that the
app left right before the engine does, so a hold set there is in place when the engine looks whether to stop. When the climber is
back the engine hears it first. A hold that comes later has to wake the scheduler too (`wakeDownloads`), because the
cycle ended when the app was left.

**Who releases it.** The caller, on every way out: completion, expiry, service timeout, sign-out and board
removal. `setSigningOut(true)` also clears it, so a missed release cannot outlive the account. Nothing clears it
for the other exits.

**Pass boards, not keys.** `holdDownloadsInBackground` builds each key with `offlineBoardKeyForBoard`, the same
encoding `syncEnabledBoards` holds. A key of another shape would match no board, and the download would pause
with nothing to say why.

**The cycle's global phases run too.** Under a hold, deletions and the user-table pulls also run in the
background, for the whole account and not just the held board. That is by design: it is how deletes converge.

What runs under a hold, with the app in the background:

| Work                                                               | Runs?                                                                                          |
| ------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------- |
| Deletions, user tables, coverage check                             | Yes. They come before a board's last pages, so the held board cannot finish without them.      |
| The held boards: manifest, transfer, import, grades, paged crawl   | Yes                                                                                            |
| Any other enabled board                                            | No. It is skipped, not the cycle. A transfer already in flight finishes and its file is kept.  |
| The outbox                                                         | No. Queued ticks still wait for the foreground.                                                |

**What waits for the app.** A hold can end with half a second's notice, so under one nothing starts that can't stop
within that. These steps are not batched, and one can take seconds:

| Step                                                                     | Under a hold in the background                                   |
| ------------------------------------------------------------------------ | ---------------------------------------------------------------- |
| Reconcile, when the phone already has climbs of that layout              | Not started. The board's hold ends and it waits for the app.     |
| Reconcile, when it has none                                              | Skipped: there is nothing to delete. A first download goes on.   |
| Coverage reset of the user tables                                        | Not started. Every held board waits for the app.                 |
| Hold index build                                                         | Skipped. The next cycle in front, or the first reader, builds it. |
| Rows of an archived spray wall                                           | Not started. The cycle ends as `interrupted`.                    |
| `quick_check`, counts, watermarks, the staging table                     | Run. They hold no transaction on the database and `interruptSync` ends them. |

A step of the table that began in front goes on when the app is left with a hold. It stops in the middle, like a page, if
that hold ends. The index build stops after the short chunk it is in.

`VACUUM` and the truncating checkpoint only run from the climber's own storage actions, and migrations only at launch.
There is no `ANALYZE`. So a second size of a layout, a repair and an import that broke off half way wait for the app.
`isWaitingForForeground(scopeKey)` says so, and `setBackgroundHold` refuses that board until the app is back
(`deferToForeground`). The row in Long tasks is "paused by the system" for now.

An import commits at most `SNAPSHOT_IMPORT_HELD_BATCH_ROWS` (500) rows at a time while it is held, and 5,000 as ever in
front. The size is read before each batch. This is the fallback behind the interrupt described below. The slowest phone
measured writes 2,798 rows a second, so 180 ms instead of 1.8 seconds, but that was with the app in front. A held batch
has not been measured yet and can be slower.

A cycle that skipped a board ends as `interrupted`, so it does not move `lastSyncedAt`, and the next foreground
picks the board up. Sign-out, an account wipe and removing the board all beat a hold. A transfer that fails
under a hold is a real failure and spends its retry budget: the process was awake, so suspension did not kill it.

Guards ask `shouldYield()` for work the whole cycle needs and `shouldYield(scopeKey)` for one board. Without a
hold both are `isBackgrounded()`. The drainer reads `isBackgrounded()` directly.

**When the task expires.** In this order:

1. Drop the hold **synchronously** in the expiry handler, before anything else and with nothing awaited. Every guard
   reads "stop" by the time the call returns, and the teardown listeners have run. `setBackgrounded(true)` will not
   fire again, so the release has to.
2. No new fetch, page or import transaction starts. A page on the wire is dropped and its cursor stays put.
3. The transaction in progress rolls back. `stopWithHold` (`db/stop-with-hold.ts`) interrupts the statement that runs
   (`interruptSync`), again every 25 ms until it is over, because SQLite ignores an interrupt while no statement has
   begun. Nothing after it gets through but `ROLLBACK`, and no new `COMMIT`. Android may hold JS timers back while the
   app is away, and then only the first interrupt is sent. A page's cursor and an
   import's checkpoints are in that transaction, so the next cycle does the same rows again. An import ends with
   `SnapshotYieldedError`: no retry budget spent, the downloaded file kept. The last batch commits its checkpoints and
   marker together, so an import that got that far stays imported.
4. Do **not** close the database.
5. Tell the OS the task is done when `pullSync` settles.

An import that started in the foreground with no hold runs on in the background, as it did before holds existed.
Only a board that lost its hold in the background during this cycle stops in the middle of a transaction. That is the moment the OS
is known to be about to suspend.

`Offline Board Download Completed` and `Offline Board Download Failed` carry `backgroundHeld: true` when the
board ran in the background under a hold in that cycle. Failed also says what ended the hold and so stopped it:
`holdExpired: true` when the system ended the task, `deferredToForeground: true` when the engine let go itself because
the next step waits for the app. Never both, and all of them are absent otherwise.

### Keeping the screen awake during a download (#4310)

A Kilter download is 110 MB plus an import and takes 20 to 60 seconds. In the 14 days to 2026-10-11, 17% of the
iOS people who started one had it cut off by the phone locking (`aborted-background`), and their median download
took 493 s against 44.5 s for a clean run. So the app holds the screen on while a download a person started is
running. `expo-keep-awake` was already in the binary; this is JavaScript only.

`OfflineDownloadKeepAwake` (`packages/mobile/src/components/offline-download-keep-awake.tsx`) is mounted at the
root beside `OfflineSyncBridge`. It renders nothing and calls `useKeepAwakeWhile(active, 'offline-download')`.
`active` is one boolean from `packages/mobile/src/offline/download-keep-awake-store.ts`, and the component
re-renders only when it flips. All four of these have to hold (`shouldKeepScreenAwake` in
`download-keep-awake.ts`):

- **A user-started download is in flight.** The running cycle has emitted a progress frame naming a board in the
  user-started set, and that board has not finished.
- **The app is in the foreground.** `inactive` counts as foreground, the same as the engine's own guard.
- **Progress arrived in the last 60 seconds.** A stalled transfer does not keep a phone awake in a pocket.
- **The lock has been held under 10 minutes for this download.** Time is added up across stretches, and each
  stretch costs at least 30 seconds however short it was. A retry tap starts a fresh 10 minutes.

The 30 second minimum is what makes the cap a bound on screen time and not only on held time. Letting go and
taking the lock again restarts the phone's own auto-lock countdown, so a download whose cycle fails half a
second after its first frame, on every 30 second scheduler retry, would otherwise keep the screen on for hours
while charging almost nothing. With the minimum, one tap can take the lock at most 20 times. Thirty seconds is
the shortest auto-lock iOS offers and the one Low Power Mode forces. The cap lives in memory, so relaunching the
app also starts a fresh one.

Screenshot mode never holds the lock, and Expo web is inert because no engine publishes frames there.

**User-started** means a tap. `markBoardsEnabled` and `retryFastDownload` (`use-board-downloads.ts`) add the scope
key to the `offlineUserStartedDownloads` setting, so a download that resumes after a relaunch still counts. The
three triggers that are not a tap are left out: `auto-download-all`, `adopt-auto` and `owned-wall`. An entry goes
when `Offline Board Download Completed` fires, when the end of a cycle finds the board already complete on disk,
or when the board leaves `syncEnabledBoards`. Removal and the My Boards toggle take the board out of that setting
as their first step. Sign-out empties it near the end, after several awaited cleanup steps
(`runSignedOutCleanup` in `auth-provider.tsx`); the lock goes earlier than that, when sign-out tears the running
cycle down. The store drops a board's cap and telemetry record at the same moment. The routine sync
of a board that is already downloaded is never in the set, so it never holds the screen on.

**Which frame belongs to which board** is decided in one function, `downloadProgressSubject`. A bootstrap frame
carries the scope key, a paged-crawl frame carries `table:scopeKey`, and deletions and user-table frames are
shared work. Shared work counts as progress for a download once that download has been named in the cycle.
Frames for another board change nothing.

The engine has no terminal failure for a download. When the fast path gives up, the board moves to the paged
crawl, which is still the same download and still holds the screen on, up to the 10 minute cap.

Known gaps:

- **The grades artifact.** Its transfer and import emit no progress frames, so the 60 second rule is the only
  cover: a grades stretch longer than a minute releases the lock. On a resumed cycle the grades retro-fit also
  runs before any frame names the board, so the lock is not taken for it at all.
- **A board queued behind another.** A tapped board gets no hold until its own frames start, so it is not
  covered while the board ahead of it downloads.
- **The foreground debounce is unchanged.** A return to the foreground still waits `FOREGROUND_DEBOUNCE_MS`
  (2 s) before a cycle starts. Skipping it for a pending download was tried and dropped: the manifest request is
  an ordinary `fetch`, and one that fails because the link is not back yet counts against the two manifest waits
  a fresh board gets before it falls back to the paged crawl (`MAX_MANIFEST_WAIT_FAILURES`), and then waits 30 s
  for the retry.

**Telemetry.** `Offline Board Download Completed` and `Offline Board Download Failed` carry two more props.
Neither is sent on the three `abandoned-*` failure reasons.

- `keepAwake`: the lock was held for this download at some point since it started or since the app launched.
  Do not compare `true` against `false` to measure the effect. `false` is mostly the automatic downloads, which
  are different boards and sizes, so it is not a control group. Compare before and after this change, on the
  tapped triggers.
- `suspendedMs`: iOS only, absent elsewhere. The store runs a 1 s JS timer while a cycle is running and adds up
  every gap over 3 s while this board was the one downloading. On iOS a gap that long means the process was
  suspended. On Android, React Native stops JS timers when the activity pauses while JS keeps running, so the
  same gap is ordinary work there. It covers one cycle, like the phase timings. Filter on `suspendedMs = 0` for
  clean-run phase percentiles. Subtracting it from a phase gives a lower bound, because iOS keeps a transfer
  going while the app is suspended. It does not cover `durationMs`. Expect 0 on a paged crawl even when the
  phone was locked: backgrounding interrupts that cycle within a second, before the process is suspended. It can
  only be non-zero for work that keeps its cycle alive through a suspension, such as the snapshot import.

### Backend reachability (#4862)

Until #4862 the app had exactly one connectivity signal — React Query's `onlineManager`, seeded from
NetInfo `isConnected` — and every "am I offline" branch mirrored it. A dead backend, a captive portal
or a dead gym-wifi upstream all read *online*, the interactive GraphQL client had no deadline, and
during the 2026-08-29 Postgres outage the app degraded to spinners on every screen while a queued tick
could be dead-lettered on its first drain attempt (the backend masked the DB failure as HTTP 200 +
`INTERNAL_SERVER_ERROR`, which the classifier read as a non-retryable verdict).

**One composed store.** `packages/mobile/src/lib/connectivity/connectivity-store.ts` is a pure state
machine (I/O injected, bound by `start-connectivity.ts` from `query-provider.tsx`) and the **single
writer** of `onlineManager.setOnline`:

```
effectiveOffline = offlineMode || device === 'offline' || (detectionEnabled && backend === 'unreachable')
reason           = offline_mode | device_offline | backend_unreachable | null   (that priority)
```

Every existing `useIsOffline()` / `onlineManager.isOnline()` consumer, the read interceptor, the
drainer gate, React Query's retry pausing and `refetchOnReconnect`, and the `connectivity` super
property flip together. Consumers that need *why* read `reason` (`useConnectivity()`).

**Unreachable is confirmed by a probe, never by one failed request.** The GraphQL fetch chokepoint
(`graphqlFetchGated` in `lib/graphql/client.ts`) reports every outcome; a classified failure (5xx,
transport, our 20 s timeout, or a 200 whose body carries `INTERNAL_SERVER_ERROR`) only triggers a
`GET /health/db` probe (5 s, rate-limited to one per 10 s while reachable, never while the device is
offline / offline mode / detection off). Only a failed probe flips the state: 503 JSON → `db_down`,
502/504/other 5xx → `edge`, timeout/DNS/refused → `transport` (NetInfo is re-read first, and the
blame goes to the device unless it reports `isInternetReachable`), 2xx/3xx non-JSON → `captive_portal`
(blamed on the device). A 4xx from the probe means the server answered and never flips. While
unreachable the store polls with backoff (5, 10, 20, 30, 30… s ×(1±0.25)) only while the app is active
and the device online; foreground, a NetInfo device-back / reachability edge, the banner's Retry and
any successful request end the outage. The recovery edge fans out automatically: `refetchOnReconnect`,
the scheduler's drain+pull (its `subscribeConnectivity` trigger now subscribes to the store and emits
synchronously on subscribe, so a scheduler started mid-outage still sees the edge), the reconnect
`checkAuth`, and the party-session / climb-stats subscriptions deferred while offline.

**Fail fast.** Interactive GraphQL requests time out at 20 s (sync keeps 30 s). While
`effectiveOffline`, the chokepoint throws `BackendUnavailableError(reason)` *before*
`authenticatedFetch` — so `ensureFreshToken` never spends its 15 s either — and React Query's default
`retry` returns false for it, so screens settle into honest states in milliseconds. The error is
dropped from error reporting (a local decision, not a failure); the store emits one
`Backend Reachability Changed` event per real edge instead.

**Drainer safety.** The shared classifier now treats the masked `INTERNAL_SERVER_ERROR` shape as
retryable, 404/502/503/504 as a network stop (no `retry_count` strike), and a 500 asks the store's
deduped probe (`DrainOptions.confirmServerAvailability`) before charging the mutation; a probe that
rejects is itself "server down". The backend also answers connection-class DB failures with an honest
503.

**Default-retry (#5295).** `isRetryable` no longer dead-letters an error it cannot place. It returns
`!isPermanentRejection(error)`, so only a server's permanent verdict on this exact request stops a
replay. That verdict is read two ways, because GraphQL has no way to put one in the status line: a
resolved 400 / 403 / 405 / 409 / 410 / 413 / 415 / 422, or — on an HTTP 200 — one of the
`PERMANENT_GRAPHQL_ERROR_CODES` (`BAD_USER_INPUT`, `GRAPHQL_VALIDATION_FAILED`, `BAD_REQUEST`,
`FORBIDDEN`) in the `errors` array. A code on a **non-2xx** response is ignored: that body is an edge
error page, not a resolver's answer. `RATE_LIMITED` is deliberately absent — it is a "later", not a
"never" (#4711) — and so is the masked `INTERNAL_SERVER_ERROR`, decided retryable before this check
runs (#4862). An unrecognised code stays retryable; default-retry still governs the unknown. The old
`status === null → dead-letter` default lost a queued write on attempt 0 of 10 four separate times
(#4099 truncated 2xx body, #4027 bare NSURL prose, #4711 string `RATE_LIMITED`, #5295
`TypeError: Network request timed out`), and each fix taught the classifier one more shape rather
than changing the default. Being wrong the new way is bounded: `recordFailure` flips the row to
`dead_letter` in the same atomic UPDATE that passes `max_retries`, so a genuine bad payload still
surfaces — as `retries_exhausted` after ten attempts instead of `non_retryable` after one.

Two precision layers sit in front of that backstop so the common shapes cost zero strikes rather than
ten: `network request timed out` is a transport marker (whatwg-fetch's `xhr.ontimeout` sibling of
`network request failed`), and an edge 404 is a server-unavailable verdict. Both reach the drainer's
`networkStop`, which leaves the row pending and drains it on reconnect — the backstop alone would let
a row burn all ten strikes inside one cycle's 30 s-capped backoff, in under a minute.

Rows already at `status='dead_letter'` from those shapes are **not** revived by the classifier change.
`retryDeadLetter` (`mutation-queue/queue.ts`) and the Settings → Sync issues → Retry button are the manual
path.

**What the climber sees.** One bottom banner (`components/connectivity/ConnectivityBanner.tsx`,
folded into the bottom-chrome geometry so FABs, snackbars and toasts stack above it): "We're having
server trouble" / "No signal" / "Offline mode is on", the number of queued changes, then "Back online.
Syncing N changes…" → "All synced" on recovery. On the full-screen player the banner would cover
Log ascent, so there the top bar's caption says "No signal" / "Server down" / "Offline mode" instead
(`usePlayerOutageCaption`, same kill switch), and the banner comes back when the player closes (#9009).
`OfflineState` gained the `backend_unreachable` and
`offline_mode` reasons; the boards picker and climbs tab pick their copy by reason. The
`backend-outage-detection` mobile flag (default on) is the kill switch: off disables the flip and the
short-circuit, keeps the timeouts. A dev/tester-only Settings → Developer row, **Force server
unreachable**, pins the store for QA (`BACKEND_URL` is inlined at build time, so there is no other way
to simulate an outage on a device). The banner itself never painted in production until #5654: its
`ready` prop was frozen at `false` behind `DatabaseProvider`. It now reads readiness from
`LaunchReadyProvider`, and `connectivity-banner-kill` hides it without touching the detection above.

**Offline mode.** The climber's own switch, first row of the Offline section in Settings → General ("Offline mode"), with two
shortcuts on the banner: "Stay offline" during an outage, "Go online" to leave. It is a persisted MMKV
setting (`offlineMode`, native only — Expo web has no storage behind it and the row is not drawn
there), seeded into the store at launch by `start-connectivity.ts` and mirrored both ways, so a phone
left offline in the gym is still offline the next morning. It gates the backend GraphQL/WS traffic and
the sync engine — `effectiveOffline` goes true, `reason` reads `offline_mode`, the probe ladder stops,
and the ConnectivityBridge disposes the graphql-ws client. That dispose is a **cut, not a gate**: the next
`getWsClient()` opens a fresh socket, so each realtime consumer still owns its own gate —
`use-session-realtime` parks its join and re-joins on the store edge, and `board-presence-provider` hands
the shared presence hook a `null` client (its inert state) until offline mode goes back off. The cut also
replaces the client, so the dispose announces the dropped one (`subscribeWsClientDisposed`) and the
session engine re-binds its join, streams and listeners to whatever client `getWsClient()` returns when
it re-joins. Before that, the engine stayed on the dead client, and after offline mode on → off every
session mutation failed with "Must be in a session" (see `docs/backend/websocket-implementation.md`, "A
long-lived consumer must not keep the client it got once"). The spray-wall notification stream and the
live climb-stats stream re-bind the same way, and `execute` reads a client getter for each rate-limit
retry (#6766).
It does **not** touch analytics, Sentry, OTA updates, the board-snapshot CDN or sign-in. Turning it
back off resets `backend` to `unknown` and re-asks the server rather than trusting anything concluded
while nobody was talking to it. Sign-out resets it (`source: 'sign_out'`): a signed-out phone with the
switch still on would show a login screen whose own request is gated. The manual path flips it **before**
the best-effort queue drain, not just in `runSignedOutCleanup` — the drainer returns immediately when
`onlineManager` reads offline, and the wipe that follows deletes the writes the confirm dialog promised to
try first. Every flip files one
`Offline Mode Toggled { enabled, source, reasonBefore }` from the store binding — `reasonBefore`
separates "I chose this while everything was fine" from the banner's escape hatch during an outage.

**Sign-out and queued writes.** A manual sign-out best-effort drains the queue first (bounded at 3s so sign-out never hangs on a bad connection) after the confirm dialog. A **forced** sign-out — the auth interceptor's failed-refresh 401 or checkAuth's proactive-expiry path — deliberately skips both: the token is already dead, so the drain's requests could only fail, and there is no meaningful moment to show a dialog. Queued writes not yet flushed at that point are wiped with the rest of the local user data. This is the accepted trade-off for keeping the user-data wipe (a cross-account safety boundary on shared devices) unconditional.

**Two wipes, and which sign-out runs which** (issue #3621). `clearUserData` (`packages/mobile/src/db/connection.ts`) clears the user's own tables, the mutation queue and the user-scoped checkpoints, and deliberately keeps the downloaded board catalogs — that is what every sign-out the user did NOT choose runs: the forced 401, checkAuth's expiry, the web identity change, the confirmed-identity-changed branch. A token-refresh glitch must not cost someone a 271MB download. The exception is a session that turns out to be dead while a confirmed sign-out is still draining: the forced 401 or the expiry then takes that sign-out over, and runs its full wipe (`confirmedSignOutRef` in `auth-provider.tsx`). `purgeLocalDataForSignOut` is the **full** wipe an explicit sign-out runs (`signOut('manual')` behind the confirm, and `signOut('account_deleted')`): the same user tables **plus** `BOARD_DATA_TABLES`, then `deleteAllSyncMeta` — a whole-table `DELETE FROM sync_meta` rather than a prefix sweep, because the marker families sit across two prefix conventions and rows plus the markers describing them must die together (a surviving `scope-complete:` makes `isBoardDownloadedLocally` serve an empty catalog to local-first search as a whole board; a surviving checkpoint makes the strict `>` delta pull resume past rows that are gone) — then a `VACUUM` so the freed pages actually leave the file. It is one exclusive transaction inside AuthProvider's `setSigningOut(true)` window, so an in-flight pull page can't land after the delete. It reports `Offline Data Wiped On Sign Out` with the exact post-drain outbox depth it discarded, split into `pendingDiscarded` (writes the drain got a shot at) and `deadLettersDiscarded` (writes whose retries were already spent) — one `DELETE FROM pending_mutations` takes both, so reporting only the pending half told us zero for the loss this wipe is most likely to cause.

Both manual entry points (**Settings → Account → Sign out** and the user drawer's **Sign out**) go through `useConfirmSignOut` (`packages/mobile/src/hooks/use-confirm-sign-out.ts`), which always confirms and composes an honest message: the downloaded-boards sentence only when `board_climbs` actually holds rows (`hasDownloadedBoardData`, an O(1) `EXISTS`), plus two separate write counts from one `getOutboxSummary` read (the same gauge the drain gate and the outbox telemetry use, so the three can't disagree) — the pending one when writes are still waiting to send, and a dead-letter one when writes have already failed for good. They are separate sentences because the losses differ: a pending write still gets sign-out's drain, while a dead letter never will, so its sentence points at **Retry sync** instead. Counting only `status = 'pending'` used to tell a user whose whole outbox had dead-lettered — the writes the Sync-issues section was already offering a Retry button for — that there was nothing to lose, moments before deleting them. It probes the rows rather than the `syncEnabledBoards` toggle list or platform gate because the wipe is unconditional and the rows are what it deletes. The hook does **not** drain: `signOut` already runs its own bounded 3s drain, so the count shown is pre-drain and the copy promises an attempt to sync rather than a guaranteed discard. The confirm lives in the hook, not in `signOut`, so the forced paths can't inherit it.

### Spray climb writes and shared drafts

Native spray climb creation and updates use the existing mutation outbox. `SaveClimbInput.uuid` is optional for legacy callers and stable for offline saves; replaying a create returns the same owned climb without generating another row or announcement. The local climb and queued mutation commit in one transaction. `pending_mutations.entity_key` identifies the climb, and `depends_on_key` holds later edits or ticks while their parent operation remains pending or rejected. Unrelated mutations remain runnable. Pending authored climb rows are protected from pull overwrites; the acknowledgement hook reconciles canonical documents before removing the operation.

Opening an active spray wall starts its first download for the signed-in account, while respecting later manual disable/removal choices. Per-scope capabilities are retained independently of recent-board card eviction. Shared `SyncOptions.getSprayWallUuid` injects the matching wall UUID into climbs, stats, grades, wall geometry, and the empty-page retirement confirmation. Every backend query binds the UUID to the requested layout and rechecks current wall policy. Spray-only refresh revisions replay existing climbs, stats and grades so newly shared old drafts arrive without resetting catalogue-board downloads.

### Per-board selective sync

User data (ticks, playlists, favorites, follows) syncs on native with no per-board opt-in. Board reference data syncs per-**scope**, where a scope is one `(boardType, layoutId, sizeId)` a user made available offline in **My Boards** (the offline toggle writes an encoded `"boardType:layoutId:sizeId"` key into `syncEnabledBoards`). Downloading always pulls **all sets** for that layout/size — a fixed superset that stays cacheable across users. `syncClimbs`/`syncClimbStats` take optional `layoutId`/`sizeId` args to scope the pull server-side (see the manifest); `sizeId` is ignored for moonboard. Checkpoints are keyed by `(tableName, scopeKey)` so each scope resumes from its own cursor. They survive a forced sign-out (the rows do too) so the next sign-in doesn't re-crawl; an explicit sign-out deletes both (see **Sign-out and queued writes** above).

**Turning the toggle off does not delete anything** — the rows and checkpoints are the expensive shared cache, so re-enabling resumes from the checkpoint instead of re-crawling. Reclaiming that disk space is a separate, explicit action: **More → Storage** (`StorageSettingsScreen`), which lists every scope that has rows (not just the enabled ones — a forced sign-out clears `syncEnabledBoards` while deliberately keeping the rows, and a kill-switch rollback leaves rows with the toggle unavailable, so "has rows, not enabled" is a real state, never an orphan to auto-reap). Removal goes through `removeOfflineBoard` (`packages/mobile/src/offline/remove-offline-board.ts`) → `removeBoardScopeData` (`@boardsesh/offline-sync`'s `sync/scope-teardown.ts`), which drops the scope's rows **and every `sync_meta` marker describing them in one exclusive transaction**: a surviving checkpoint would make the strict-`>` delta pull resume past the deleted rows and never revisit them, permanently gutting the catalog while `scope-complete:` still advertised it as whole. See that module's header for the full hazard list. A full `VACUUM` afterwards is what actually returns the pages to the filesystem (`db/vacuum.ts`).

**Local-first browse (live).** Climb **search + count + detail** are **local-first**: whenever the active board's exact scope is downloaded and the filters are on-device-expressible, they read local `board_climbs`/`board_climb_stats` (`search-climbs-local.ts` / `get-climb-local.ts`, mirroring the server's LEFT-JOIN standard search) **even while online** — a local query is far faster than a network round-trip. Freshness comes from the background sync (foreground + reconnect), which invalidates `['searchClimbs']`/`['climb']` after each pull so the next local read reflects new data (once per phase, and the search keys only for the board whose rows moved: see `docs/data/offline-reads.md` → "Cache invalidation"); a downloaded board reads local regardless of connectivity, so connectivity isn't part of the query key. The **network** is used only when there's no usable local data: the board isn't downloaded, or the filter needs a table we don't sync. **Limitations:** filters needing un-synced tables — hold-state (STARTING/HAND/FOOT/FINISH), zone, tall/wide, beta-video — and non-spray draft searches go to the network (online) or are unavailable (offline); downloaded spray walls support both own-draft and wall-wide draft searches locally; name search is ASCII-case-insensitive only; climb-detail satellites (comments, beta links, stats history) are network-only and absent offline. **Similar climbs** is the exception: it is **local-only** — answered from the downloaded board's device-derived holds index, online and offline, and never from the network for non-admins (a board that is not downloaded gets a download offer instead; see `docs/data/offline-reads.md`, "Expensive catalogue reads are local-only"). Trade-off: on a downloaded board, online reads reflect the last sync rather than the live server (acceptable for a climb catalog; the sync keeps it current).

**The default sort is read off an index (schema v13).** Until v13 every page of a downloaded board's list cost the same: `searchClimbsLocal` visited every listed climb on the board (298,088 on a Kilter download), ran two `json_each` probes and a stats lookup on each, sorted what was left and kept one page. The default sort, "most ascents first at this angle", is also the order of `idx_stats_ascents`:

```sql
CREATE INDEX idx_stats_ascents ON board_climb_stats (board_type, angle, ascensionist_count DESC, climb_uuid DESC)
  WHERE ascensionist_count > 0;
```

For that sort the search walks the index instead (the "ranked walk" in `search-climbs-local.ts`): read the angle's stats rows in rank order, join each climb by primary key, apply the same `WHERE`, stop at the row that fills the page.

| Page of 30, Kilter Original 12x12 at 40 degrees | Full query | Ranked walk |
| --- | --- | --- |
| iPhone 13 Pro, pages 0 to 14 while scrolling | 1.4 to 2.2 s, median 1.7 s | 2 to 36 ms, median 6 ms |
| iPhone 13 Pro, launch to the first page on screen | about 4.3 s | about 2.6 s |
| Laptop, first page | 520 ms | 0.1 ms |
| Laptop, 5,000 rows deep | 820 ms | 14 ms |

The rules that keep the two readers interchangeable:

1. **The walk answers only a full page.** A climb somebody has sent sorts before every climb nobody has (a count of 0, then no count), so the walk's rows are a prefix of the full query's. It is trusted only when it returned `pageSize + 1` rows. A page that reaches the unsent climbs, or that the walk could not fill, goes to the full query, which is unchanged.
2. **A wasted walk is bounded, three ways.** It reads at most `max(12,000, 25 x rows wanted)` ranks, found by reading the row at that rank from the index first. It never reads more than an eighth of the layout's listed climbs (counted once per connection, kept five minutes): the full query's cost follows the layout, while the ranking is shared by every layout of the board type, so Kilter Homewall (28,977 climbs, a 92 ms full query on a laptop) next to Kilter Original (298,088) gets 3,622 ranks and not 12,000. And a walk that came up short is remembered for a minute: the same search is not walked again at that page or deeper. A filter the ranking is sparse in therefore pays for one wasted walk, 5 to 25% of the full query it falls back to on a laptop, and not one per page.
3. **Sparse filters never try it.** Name, setter, followed setters, hold filters, projects, benchmarks and the "only climbs I sent / tried / rated" filters go straight to the full query (`canWalkAscentsRanking`). So do every other sort, ascending ascents and cross-angle stats, whose order the index does not have.
4. **Both readers share one `WHERE` and one column list.** A new filter added to `buildJoinAndWhere` reaches both. A change to the default sort's key or tie-break has to change the index too, or leave the walk.

The index is partial because 4 in 10 stats rows are climbs nobody has sent, which the walk never needs: 12 MB on a 293 MB Kilter database, where indexing every row would be 19.5 MB. A statement must say `ascensionist_count > 0` in those words for SQLite to accept `INDEXED BY idx_stats_ascents`. Costs: the index is built once in migration v13 (0.4 s on an iPhone 13 Pro holding two Kilter boards), and it is one more b-tree to maintain while a download imports stats (1.6 to 1.9 s more on a laptop for a Kilter board's 372,524 rows; not measured on a phone). It is a device-only statement, so snapshot artifacts do not carry it.

```typescript
const enabledBoards = getMMKVPreference<string[]>('sync_boards') ?? [];

// Sync user data (always)
await syncTable(db, 'boardsesh_ticks', 'syncTicks');
await syncTable(db, 'playlists', 'syncPlaylists');
await syncTable(db, 'playlist_climbs', 'syncPlaylistClimbs');
await syncTable(db, 'user_favorites', 'syncFavorites');
await syncTable(db, 'user_follows', 'syncUserFollows');
await syncTable(db, 'setter_follows', 'syncSetterFollows');
await syncTable(db, 'playlist_follows', 'syncPlaylistFollows');
await syncTable(db, 'board_climb_aliases', 'syncClimbAliases');

// Sync reference data for enabled boards only
for (const boardType of enabledBoards) {
  await syncTable(db, 'board_climbs', 'syncClimbs', { boardType });
  await syncTable(db, 'board_climb_stats', 'syncClimbStats', { boardType });
}
```

### Pull client implementation

```typescript
async function syncTable(
  db: SQLiteDatabase,
  tableName: string,
  queryName: string,
  extraVars?: Record<string, unknown>,
) {
  const checkpointKey = extraVars?.boardType ? `${tableName}:${extraVars.boardType}` : tableName;
  let cursor = await getCheckpoint(db, checkpointKey);
  let hasMore = true;

  while (hasMore) {
    const result = await graphql(queryName, {
      cursor,
      limit: 500,
      ...extraVars,
    });

    const { documents, cursor: newCursor, hasMore: more } = result;

    if (documents.length === 0) break;

    // One exclusive transaction per page; rows go in as multi-row
    // INSERT OR REPLACE ... VALUES (...),(...) statements chunked to
    // floor(999 / columnCount) rows so a statement never exceeds SQLite's
    // bind-variable limit (see upsertDocuments in pull-client.ts).
    await db.withExclusiveTransactionAsync(async (tx) => {
      for (const rows of chunk(documents, multiRowChunkSize(columns.length))) {
        const values = rows.flatMap((row) => columns.map((column) => toSqliteValue(row[column])));
        await tx.runAsync(buildMultiRowInsertSql(tableName, columns, rows.length), values);
      }
    });

    await setCheckpoint(db, checkpointKey, newCursor);
    cursor = newCursor;
    hasMore = more;
  }

  // After sync pull, invalidate relevant TanStack Query keys
  invalidateQueriesForTable(tableName);
}
```

## Delete handling — sync_deletions table

One new table with per-table trigger variants. Existing queries untouched — no soft-delete migration.

```sql
CREATE TABLE sync_deletions (
  id bigserial PRIMARY KEY,
  table_name text NOT NULL,
  record_id text NOT NULL,  -- uuid or id::text or composite PK concatenation
  user_id text,             -- scoped by user for privacy (NULL for reference data)
  deleted_at timestamp NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_sync_deletions_user_since ON sync_deletions (user_id, deleted_at);
```

### Per-table trigger functions

Different tables use different identifier columns:

```sql
-- For tables with uuid + user_id (boardsesh_ticks, playlists)
CREATE FUNCTION log_deletion_uuid() RETURNS TRIGGER AS $$
BEGIN
  INSERT INTO sync_deletions (table_name, record_id, user_id)
  VALUES (TG_TABLE_NAME, OLD.uuid, OLD.user_id);
  RETURN OLD;
END; $$ LANGUAGE plpgsql;

CREATE TRIGGER trg_ticks_delete AFTER DELETE ON boardsesh_ticks
  FOR EACH ROW EXECUTE FUNCTION log_deletion_uuid();
CREATE TRIGGER trg_playlists_delete AFTER DELETE ON playlists
  FOR EACH ROW EXECUTE FUNCTION log_deletion_uuid();

-- For tables with integer id + user_id (user_favorites)
CREATE FUNCTION log_deletion_id_user() RETURNS TRIGGER AS $$
BEGIN
  INSERT INTO sync_deletions (table_name, record_id, user_id)
  VALUES (TG_TABLE_NAME, OLD.id::text, OLD.user_id);
  RETURN OLD;
END; $$ LANGUAGE plpgsql;

CREATE TRIGGER trg_favorites_delete AFTER DELETE ON user_favorites
  FOR EACH ROW EXECUTE FUNCTION log_deletion_id_user();
CREATE TRIGGER trg_pins_delete AFTER DELETE ON user_playlist_pins
  FOR EACH ROW EXECUTE FUNCTION log_deletion_id_user();

-- For follow tables (integer id + follower_id as the user column)
CREATE FUNCTION log_deletion_follow() RETURNS TRIGGER AS $$
BEGIN
  INSERT INTO sync_deletions (table_name, record_id, user_id)
  VALUES (TG_TABLE_NAME, OLD.id::text, OLD.follower_id);
  RETURN OLD;
END; $$ LANGUAGE plpgsql;

CREATE TRIGGER trg_user_follows_delete AFTER DELETE ON user_follows
  FOR EACH ROW EXECUTE FUNCTION log_deletion_follow();
CREATE TRIGGER trg_setter_follows_delete AFTER DELETE ON setter_follows
  FOR EACH ROW EXECUTE FUNCTION log_deletion_follow();
CREATE TRIGGER trg_playlist_follows_delete AFTER DELETE ON playlist_follows
  FOR EACH ROW EXECUTE FUNCTION log_deletion_follow();

-- For playlist_climbs (integer id, no direct user_id — resolve via playlist ownership)
CREATE FUNCTION log_deletion_playlist_climb() RETURNS TRIGGER AS $$
DECLARE
  owner_id text;
BEGIN
  SELECT po.user_id INTO owner_id
  FROM playlist_ownership po
  WHERE po.playlist_id = OLD.playlist_id
  LIMIT 1;
  INSERT INTO sync_deletions (table_name, record_id, user_id)
  VALUES (TG_TABLE_NAME, OLD.id::text, owner_id);
  RETURN OLD;
END; $$ LANGUAGE plpgsql;

CREATE TRIGGER trg_playlist_climbs_delete AFTER DELETE ON playlist_climbs
  FOR EACH ROW EXECUTE FUNCTION log_deletion_playlist_climb();

-- For board_climb_stats (composite PK, no user — reference data deletion)
CREATE FUNCTION log_deletion_climb_stats() RETURNS TRIGGER AS $$
BEGIN
  INSERT INTO sync_deletions (table_name, record_id, user_id)
  VALUES (TG_TABLE_NAME,
    OLD.board_type || ':' || OLD.climb_uuid || ':' || OLD.angle::text,
    NULL);
  RETURN OLD;
END; $$ LANGUAGE plpgsql;

CREATE TRIGGER trg_climb_stats_delete AFTER DELETE ON board_climb_stats
  FOR EACH ROW EXECUTE FUNCTION log_deletion_climb_stats();
```

The `syncDeletions` pull query is scoped by user (for user data) and includes reference data deletions (where `user_id IS NULL`):

```sql
SELECT table_name, record_id, deleted_at, id AS sync_seq
FROM sync_deletions
WHERE (user_id = $userId OR user_id IS NULL)
  AND (deleted_at, id) > ($since_ts, $since_seq)
ORDER BY deleted_at ASC, id ASC
LIMIT $limit;
```

Periodic cleanup: `DELETE FROM sync_deletions WHERE deleted_at < NOW() - INTERVAL '90 days'` (the daily
`pruneSyncDeletions` job).

Because that prune is a hard delete and the query above is a strict `>` keyset, a device that has been
away longer than the window can never be served the tombstones removed in the meantime. The client
guards it with a wall-clock **deletions-coverage marker** (`sync_meta['deletions-coverage']`, written
only when a deletions pull reaches its tail — never the checkpoint's own age, which stands still on a
device whose user simply deleted nothing). Once the marker is older than `90 - 10 = 80` days, `pullSync`
probes the network first and then rebuilds the local **user** tables from scratch: it deletes the rows of
every `USER_DATA_TABLES` entry plus their checkpoints and `checkpoint:deletions`, and the same cycle
re-pulls them from the epoch.

Downloaded board catalogs are deliberately left alone — no production path emits a board tombstone (the
only DELETEs of `board_climbs` / `board_climb_stats` run inside the transaction that sets
`boardsesh.suppress_sync_tombstones`), so clearing them would recover nothing and cost a full
re-download. `pending_mutations` is never touched either: unsynced local writes are not recoverable from
the server. Both numbers live in one place, `packages/shared/offline-sync/src/sync/retention.ts`, which
the backend prune job imports. See `sync/deletions-coverage.ts` for the invariant.

## Backend support

The backend half shipped in [`0144_offline_sync_backend.sql`](../../packages/db/drizzle/0144_offline_sync_backend.sql)
and [`0146_offline_sync_followups.sql`](../../packages/db/drizzle/0146_offline_sync_followups.sql):
`updated_at` columns with a `BEFORE UPDATE` trigger on every synced table (so raw-SQL writers such as
`recomputeClimbStats` stamp it too), a `sync_seq` cursor column on `board_climb_stats`, the
`sync_deletions` table with its per-table trigger functions, an optional client-supplied `uuid` on
`saveTick` and `createPlaylist`, and the idempotent `addFavorite` / `removeFavorite` pair that replaces
`toggleFavorite` in the sync path. On `boardsesh_ticks`, `updated_at` moves on a `session_id`-only change
so a session regroup reaches the device; the server-only `edited_at` column (migration 0374) does not, and
the Aurora/Kilter edit guards read it instead (see
[Edit time versus sync cursor](inferred-sessions.md#edit-time-versus-sync-cursor)). `edited_at` is not in
the pull payload or the phone's schema. `board_climb_aliases` is still not synced, so a duplicate Kilter uuid
that only resolves through an alias reads as empty with no signal.

### Sync resolvers

[`sync-table-manifest.md`](sync-table-manifest.md) owns the resolver list and each table's cursor, scope,
seq column and document shape. Every resolver pages with the composite cursor `(updated_at, id/sync_seq)`,
scoped by user for user data and by board for reference data.

## React integration

### TanStack Query for local SQLite queries

TanStack Query works as a reactive wrapper around local SQLite queries. Set `staleTime: Infinity` for local queries (the data is always fresh — it's on disk). Invalidate manually after sync pulls and local writes.

```typescript
function useTicksForClimb(climbUuid: string, boardType: string) {
  const db = useSQLiteDatabase();
  return useQuery({
    queryKey: ['ticks', climbUuid, boardType],
    queryFn: () =>
      db.getAllAsync('SELECT * FROM boardsesh_ticks WHERE climb_uuid = ? AND board_type = ? ORDER BY climbed_at DESC', [
        climbUuid,
        boardType,
      ]),
    staleTime: Infinity, // local data, never stale — invalidate explicitly
  });
}

function useClimbSearch(boardType: string, angle: number, filters: SearchFilters) {
  const db = useSQLiteDatabase();
  return useQuery({
    queryKey: ['climb-search', boardType, angle, filters],
    queryFn: () =>
      db.getAllAsync(
        `SELECT c.*, cs.display_difficulty, cs.quality_average, cs.ascensionist_count
       FROM board_climbs c
       LEFT JOIN board_climb_stats cs ON c.uuid = cs.climb_uuid AND cs.angle = ?
       WHERE c.board_type = ? AND c.is_listed = 1
       AND (? IS NULL OR cs.display_difficulty BETWEEN ? AND ?)
       ORDER BY cs.quality_average DESC NULLS LAST
       LIMIT 50`,
        [angle, boardType, filters.minGrade, filters.minGrade, filters.maxGrade],
      ),
    staleTime: Infinity,
  });
}
```

### Cache invalidation after sync and writes

```typescript
function invalidateQueriesForTable(tableName: string) {
  switch (tableName) {
    case 'boardsesh_ticks':
      queryClient.invalidateQueries({ queryKey: ['ticks'] });
      queryClient.invalidateQueries({ queryKey: ['logbook'] });
      break;
    case 'board_climbs':
    case 'board_climb_stats':
      queryClient.invalidateQueries({ queryKey: ['climb-search'] });
      break;
    case 'playlists':
    case 'playlist_climbs':
      queryClient.invalidateQueries({ queryKey: ['playlists'] });
      break;
    case 'user_favorites':
      queryClient.invalidateQueries({ queryKey: ['favorites'] });
      break;
    // ... follows, pins
  }
}
```

### Writing records offline

```typescript
async function saveTick(db: SQLiteDatabase, tickData: TickInput) {
  const tickUuid = crypto.randomUUID();

  // 1. Write to local SQLite immediately
  await db.runAsync(
    `INSERT INTO boardsesh_ticks (uuid, board_type, climb_uuid, angle, status,
     attempt_count, quality, difficulty, comment, climbed_at, is_mirror, is_benchmark,
     created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'), datetime('now'))`,
    [
      tickUuid,
      tickData.boardType,
      tickData.climbUuid,
      tickData.angle,
      tickData.status,
      tickData.attemptCount,
      tickData.quality,
      tickData.difficulty,
      tickData.comment ?? '',
      new Date().toISOString(),
      tickData.isMirror ? 1 : 0,
      tickData.isBenchmark ? 1 : 0,
    ],
  );

  // 2. Queue the mutation for server sync
  await db.runAsync(
    `INSERT INTO pending_mutations (table_name, operation, payload, idempotency_key)
     VALUES ('boardsesh_ticks', 'create', ?, ?)`,
    [JSON.stringify(tickData), tickUuid],
  );

  // 3. Invalidate specific TanStack Query keys
  queryClient.invalidateQueries({ queryKey: ['ticks'] });
  queryClient.invalidateQueries({ queryKey: ['logbook'] });

  // 4. Attempt immediate sync
  drainMutationQueue(db);
}
```

## Startup lock model

SQLite allows exactly one writer per database file. Everything below shares one
`boardsesh.db`, so who holds that write lock at launch — and for how long — decides
whether offline storage comes up at all.

**Who holds it**

| Writer                                                    | Connection                                                  | Lock window                                                                                                                                    |
| --------------------------------------------------------- | ----------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| Startup DDL (`ensureMutationQueueTable`, `runMigrations`) | the app's main connection                                   | milliseconds on a warm install; the full migration set on an upgrade; none at all when the file belongs to a newer bundle (see "Older JS on a newer database") |
| Snapshot import (`bootstrapScopeFromSnapshot`)            | its own native connection (`withExclusiveTransactionAsync`) | separate `BEGIN EXCLUSIVE` transactions for reconciliation, row batches and final checkpoints |
| Paged crawl (`pull-client`)                               | its own native connection                                   | one `BEGIN IMMEDIATE` per page with up to 5 seconds for setup and lock acquisition after queue admission |
| `VACUUM` / teardown deletes                               | the main connection                                         | 5-20s on a 200-400MB file                                                                                                                      |

`OfflineBoardDownloadCompleted.durationMs` is **not** a lock-hold measurement. It is
stamped when the cycle first touches a scope and covers the manifest fetch and the
artifact download as well as the import — mostly network. Sizing a retry window off
it overstates the real contention by an order of magnitude. The measurement that
does describe the lock is `Offline SQLite Init Recovered`'s `elapsedMs`: how long a
launch that lost the lock took to win it back.

The main connection, bulk importer and individual writers set
[`main.journal_size_limit`](https://www.sqlite.org/pragma.html#pragma_journal_size_limit)
to 16 MiB. SQLite can trim the retained WAL when it safely reuses it. An active
reader can still pin a larger WAL during import. No forced checkpoint or reader
interruption is required.

### How interactive writes get a turn

The [write coordinator](../../packages/shared/offline-sync/src/db/write-coordinator.ts)
orders individual transaction attempts on the same published database handle.
When a page or snapshot batch finishes, a waiting tick, outbox-only tick fallback,
favorite or follow can go ahead of the next batch. After three consecutive
foreground admissions past waiting background work, a background writer gets a
turn. Each priority runs in arrival order.

Ticks, favorites and other interactive saves keep their place in the queue
until the tap's nine-second deadline.
After admission, SQLite can wait up to 2.5 seconds on the first attempt,
1.5 seconds on retry and one second per outbox-only attempt. The time left
before the original deadline caps each wait. Expired waiters leave without opening a
transaction. An admitted writer keeps its turn through commit or rollback.
Never re-enter the coordinator from a transaction. Pass the transaction executor
to nested helpers and keep network I/O and retry delays outside the turn.

Mobile captures the account generation, account wipe epoch and nine-second
deadline once for a tick and its outbox-only fallback. Both paths and the direct
save use the same tick UUID. A sign-out or account wipe invalidates pending
writes. Compacting storage interrupts sync while preserving these writes.
Opposite taps on the same follow or playlist wait in tap order across
retries. All favorites wait in one queue: a remove takes the climb's duplicates off
too, so it can name another climb than the save tapped after it. Unfollowing
a setter can also remove a linked user follow, so all follows wait in one queue.
Each tap has nine seconds starting at the tap. If that time runs out before the
retry loop starts, PostHog records `Offline Local Write Attempt Failed` with
`attempts: 0`, `outcome: exhausted` and the elapsed time since the tap.
The event's `outboxOnly` flag identifies the smaller tick fallback.
Both this event and `Offline Tick Local Write Failed` use `lockSource` to
distinguish an app deadline (`writer_timeout`, including connection setup)
from a SQLite lock error (`sqlite`). Sentry uses the tag `lock_source`.

The coordinator tracks one JavaScript runtime and handle. Other connections,
board removal, maintenance, local climb writes, workout outbox writes and the
mutation drainer can still contend at SQLite. The coordinated deletions are
pages of remote changes applied during a pull.
For waits of at least 250 ms and expired waits, the mobile adapter adds an
`offline-sync.write-queue` breadcrumb to the error trail.
The observed owner is the writer occupying the coordinator when the wait began.
Its elapsed time includes connection setup and any native lock wait. Only
measurements taken inside an acquired transaction establish a SQLite lock hold.

When a waiter expires and the same writer still owns its turn after at least
30 seconds, mobile sends one Sentry warning (`kind: slow-write-owner`) for that
turn. Later timeouts still leave breadcrumbs. A long wait can include time
the app spent suspended. The warning never releases the writer early.

**What happens when the pull loses it anyway** (issue #5302)

Every write transaction in `pull-client` — the page upsert, the deletions page, the
refresh tail — goes through `runPullWrite`, which does two things the raw
`withExclusiveTransactionAsync` call did not:

- Opens the transaction with `beginImmediateWrite`, not a bare `applyBusyTimeout`.
  Expo's wrapper opens a DEFERRED `BEGIN`, which picks its lock from whichever
  statement runs first, and the refresh tail's first statement is a `getCheckpoint`
  SELECT. That made it a READ transaction whose later write had to upgrade, and
  SQLite does not run the busy handler on an upgrade (#4332 measured it failing in
  ~1ms against a 5,000ms `busy_timeout`). `BEGIN IMMEDIATE` makes the wait real.
- Wraps it in `runLocalWriteWithRetry` at background sizing
  (`OFFLINE_BACKGROUND_WRITE_*`: 3 attempts, 250ms gap, 20s budget, up to 5s
  for connection setup and lock acquisition after admission). A queued page
  keeps its place through the overall deadline, including the count of taps
  allowed ahead of it. Before this, a single lost lock threw out of
  `upsertDocuments` → `syncTable` → `pullSync` and ended the CYCLE — every later
  table skipped, no checkpoint advanced, no `scope-complete:` marker — so the board
  stayed stale until the next 30s wake met the same contention.

The retry loop itself stays silent in Sentry after recovery. An exhausted retry
still surfaces as a failed cycle through `warnCycleError`. Since #5851 every
`runPullWrite` whose first attempt lost the lock also
reaches PostHog as `Offline Sync Write Retried` (`site`, `sizing`, `attempts`,
`outcome`, `elapsedMs`), whatever its later attempts did: `committed`, `refused` by
its teardown guard, `aborted` by its own sentinel, or `exhausted`. An exhausted one
tags its cycle failure with `sqliteWriteSite`. The retry event's `lockSource`
describes the first contention. The cycle error's `lockSource` and Sentry's
`lock_source` describe the final failure, which can differ. Writes outside `runPullWrite` (the
drainer, the snapshot import's own batches, the foreground tick ladder) are not in
this event.

**Why the cycle never writes on the main connection** (issue #5851)

The page writes were on the ladder; the cycle's ~25 `sync_meta` marker writes were
not. They were autocommit `runAsync` calls on the main connection: the deletions
coverage stamp, `user_data_complete`, `scope-complete:`, the start stamps, and about
twenty bootstrap retry-state and fallback markers. The coverage stamp runs on every
cycle whose deletions page comes back empty, and it was the write behind Sentry
BOARDSESH-QS: `NativeStatement.runAsync` → code 5 in phase `deletions` with nothing
processed. Deletions- and bootstrap-phase cycle failures reached 6.6% of active iOS
2.6.0+18 users and 12% of Android 2001310 users in the week to 2026-10-24.

The main connection is the one place a write cannot wait. expo runs async calls on a
concurrent pool, and a convenience query keeps its statement open between the native
`run` that steps the first row and the `finalize` a JS hop later, so while local
reads refetch, the main connection is usually inside a READ transaction. An
autocommit write there is a read→write upgrade, and SQLite runs no busy handler for
an upgrade: it fails at once with SQLITE_BUSY when another connection holds the
lock, or with SQLITE_BUSY_SNAPSHOT (517, printed as plain code 5) when another
connection has committed since the read began. The 5 s `busy_timeout` never applies.
`testing/shared-main-connection.ts` reproduces both against real SQLite.

So every cycle write now goes through `runPullWrite` / `runGuardedPullWrite`: its
own connection, `BEGIN IMMEDIATE`, the background ladder. Three rules come with it:

- **The teardown guard runs inside the lock.** A marker write that waited behind
  `removeBoardScopeData` or a sign-out wipe (or lost an attempt to it and retried)
  would otherwise put back the marker the teardown just deleted — a
  `scope-complete:` with no rows behind it, or `user_data_complete` vouching for a
  wiped logbook. `runGuardedPullWrite` evaluates `canWrite` after `BEGIN IMMEDIATE`
  on every attempt.
- **A read the write depends on is read under the same lock.** A main-connection read
  can be a snapshot older than the last commit; deriving a write from it on another
  connection is a lost update (the grades attempt counter, the start stamp, the
  Started-once marker, the reused-artifact free round, the Completed event's
  `method` / `bootstrapHealed`). The other main reads in the cycle are mostly cheap
  pre-checks whose stale answer can skip a write but never cause one. The exception
  is the bootstrap phase's loop-top retry-state read: every retry-state write in that
  scope still derives from it. Those rows already committed on their own connection
  before #5851, so a stale read there is not new; the visible cost is a fallback
  caption that a concurrent "try the fast download again" just cleared, re-stamped
  until the import clears it.
- **One decision, one commit.** A retry state and its fallback caption, or the
  `bootstrap-done:` marker and the free-round clear, commit together.

Cost: each marker is one short-lived connection. A steady-state cycle with nothing
new writes one marker (deletions coverage); a board mid-download adds three (start
stamp, Started, completion). `restoreBootstrapRetryBudget`, which the Download
confirm awaits, runs on the foreground ladder (2.5 s then 1.5 s) instead.

Not covered: the mutation drainer still writes `pending_mutations` through the main
connection (`queue.ts`), and those writes now meet more cross-connection commits
than before. Watch phase-`null` `exception` cycle failures after the OTA.

The import's final transaction commits `bootstrap-done:` together with the
layout checkpoints, retry bookkeeping and deletion rewind. On restart the grades
import can reuse that layout only for the same viewer, matching climb watermarks
and the same verified snapshot build. Missing or inconsistent metadata requires
ordinary replay. An uncommitted grades file may still need to download again.

**Why the launch gate opens before the schema is ready**

`SQLiteProvider` renders nothing until its `onInit` promise resolves, so blocking
`initializeDatabase` until a retry wins would be a black screen for the length of the
chain. It therefore resolves after the FIRST attempt whatever that attempt did, and
the retries continue detached. A contended launch consequently renders the whole app
against a connection with no tables.

**The readiness contract**

- Non-React callers use `getDatabaseHandle()`, which stays `null` until migrations
  have run. They already null-check and fall back to the network.
- Callers that take the database from `useSQLiteContext()` bypass that gate — the
  provider hands out its connection regardless. Anything that **writes** through such
  a handle (the sync scheduler in `OfflineSyncBridge`, the download kick in
  `useBoardDownloads`) MUST gate on `useOfflineSchemaReady()` (`src/db/schema-ready.ts`).
- Read-only surfaces deliberately do NOT gate. They wrap their reads in a React Query
  `queryFn`, so a missing table lands in `isError` and renders the existing empty
  state; gating would strand them in a permanent spinner whenever init genuinely
  fails. They fold readiness into the `queryKey` instead, so a late flip refetches.
- Readiness can arrive late (a retry wins seconds in) and can go back to false
  (sign-out clears the handle), so it is a live store, not a one-shot flag. Anything
  that clears the database must do so through `setDatabaseHandle(null)` rather than
  poking the store, which is what keeps the two from disagreeing.

**Remounts**

`SQLiteProvider`'s effect teardown calls `db.closeAsync()`, so a remount mid-chain
closes the connection the chain captured and opens a new one. The retry chain is
single-flight for the process but retargets onto the latest connection on every
attempt. A non-lock failure against a superseded (closed) handle is treated as a
lifecycle artefact and refunded for a retry against the latest connection while the
restart allowance remains. It does not count as a lock recovery.

A superseded target is therefore a CLOSED one, which fixes where the handle may be
published: only from the ready branch in `beginInitialization`, and only when
`latestDatabase` still names the target. That is the single publish site in the
lifecycle — publishing from anywhere that cannot see the supersede check served a
closed connection with `isSchemaReady()` true, which is #5292's symptom list on every
local read (#5366). A chain that runs out of superseded refunds after a successful
attempt ends with nothing published and reports under its own
`kind: 'sqlite-init-superseded'`, kept out of the `sqlite-init` aggregate because no
lock was contended in that failure. A retry chain that exhausts its attempt window
reports genuine lock failures under `kind: 'sqlite-init'`, including when its final
attempt overlapped a remount; `superseded: 'true'` keeps that real contention visible.
If the final error instead comes from a closed handle that was superseded, the chain
rechecks connection identity after journal-mode read-back and reports a synthetic
`kind: 'sqlite-init-superseded'` event. It does not send the stale closed-handle error
through dead-handle recovery, so a healthy remount cannot be cleared or charged a
recovery attempt by an obsolete failure.

The retraction hung off the provider (`DatabaseHandleLifecycle`) does NOT beat the
close: expo-sqlite enters `closeAsync()` synchronously from the parent's cleanup, which
React runs before this child's. What it buys is the window after the unmount commit —
queries already in flight are carried by the process-lifetime reference (#5300)
and the async-operation drain described below (#5851).

### Statement cleanup and async close (#5851)

The pinned `expo-sqlite@57.0.2` patch tracks active async native helper calls,
convenience queries (`runAsync`, `getFirstAsync`, `getAllAsync`, `getEachAsync`), and
exclusive transactions until their work and helper-owned cleanup finish.
`closeAsync()` is single-flight for each JavaScript wrapper: it stops accepting new
tracked operations, waits for admitted work to drain, then closes that wrapper's
native reference. Cleanup has no timeout; closing first
would invalidate the statement it is still finalizing. If a native call never
settles, restarting the app is the recovery path; this wrapper cannot safely
force-close a connection while that call still owns it. Cached wrappers retain
independent close lifetimes, and exclusive-transaction connections use the same drain
before closing. Existing process-lifetime retention and strong wrapper pinning remain
necessary for cached native connections. A raw `prepareAsync` call is tracked only
until preparation returns: prepared-statement lifetimes, sessions, and backup
operations remain the caller's responsibility. Finish their work and release their
resources before closing the database.

**Synchronous teardown audit.** There are no production `closeSync()` calls in
`packages/mobile/`; the only calls are in the installed-patch lifecycle tests,
which exercise successful closes and assert guard errors. `SQLiteProvider` uses `closeAsync()` in
its effect teardown, and the dev lock holder awaits `closeAsync()` after its
transaction finishes. The patch deliberately rejects `closeSync()` while async
work is active or the wrapper is closing/closed. Future synchronous cleanup must
start an observed `closeAsync()` instead of assuming `closeSync()` cannot throw.

**Foreground/background ownership.** The shared offline-sync package accepts an
injected database; it never opens or closes one. Mobile AppState listeners only
set the background guard and trigger foreground sync. They neither close the
provider's wrapper nor await a close promise. Provider cleanup retracts the
published handle synchronously without awaiting the drain. A remount publishes a
new wrapper through `useOfflineDatabase()`, and the bridge's database dependency
stops the old scheduler and starts its replacement. Scheduler teardown removes
listeners, retry alarms, and its queued follow-up; it does not await SQLite close.

Strong pinning intentionally keeps old cached wrappers reachable across these
transitions, including a wrapper whose close is stalled. That protects the shared
Android native binding from garbage collection; it does **not** publish the old
wrapper again or make the replacement wait for its close promise. The dedicated
retention wrapper is never queried or closed. Exclusive-transaction wrappers
(`useNewConnection: true`) are not pinned. If an admitted sync operation itself
never settles, the shared scheduler's single-flight cycle can also remain active
and defer replacement/foreground runs indefinitely. A new wrapper cannot repair
frozen native I/O; restart remains the recovery path. No timeout force-closes or
clears that latch while the old operation can still write.

Each convenience-query statement is finalized once. SQLite frees the statement even
when `sqlite3_finalize` reports a non-success result, so both Android and iOS mark the
native statement finalized before throwing that error. If execution or reading
already failed, cleanup preserves that primary error and attaches secondary cleanup
failures for diagnosis. That is what the 2.5.0 `finalizeAsync` → "database is locked"
reports were: `sqlite3_finalize` re-reports the step's SQLITE_BUSY, and the upstream
helper's `finally` let that replace the real error. On a 2.6.0 binary the same
failure names `runAsync`; the lock it lost is the subject of "Why the cycle never
writes on the main connection" above. A cleanup failure after an otherwise successful operation
still rejects the operation. This includes `UPDATE ... RETURNING`: receiving a row
does not prove the write committed successfully.

Lock recovery retries the whole local write or transaction using the existing
`runLocalWriteWithRetry` ladders. It never retries finalization on a statement SQLite
has already destroyed. Tick rows and their outbox entries, and pulled rows and their
checkpoints, must succeed atomically on each attempt. Transaction rollback or close
failures also preserve the transaction's primary error so lock classification can
still reach those retry ladders.

Installed-source guards check the source and compiled JavaScript helpers plus the
native finalize/state/error sequence. The native changes alter the app fingerprint
and require rebuilt Android and iOS binaries; an OTA alone cannot deliver them.

Automated validation combines installed JavaScript lifecycle tests with
`scripts/__tests__/expo-sqlite-native-finalize.test.ts`, which compiles Expo's
vendored SQLite engine using a host C compiler. Real competing connections prove
that BUSY and constraint failures still destroy finalized statements, and that a
successful `RETURNING` row can precede a failed commit during finalization. The
iOS build gate also requires proof that the patched `SQLiteModule.swift` compiled.
These checks run without a physical device; they do not exercise the Android JNI
or Swift bridge at runtime or reproduce operating-system lifecycle timing.

### When the native handle dies under us (#5410)

Everything above is about a connection that is LOCKED, or one the provider CLOSED.
There is a third failure, and on Android it was the largest of the three:
BOARDSESH-G1, 239 users and 2593 events over 30 days, every SQLite consumer dead at
once until the climber force-quits.

**The mechanism.** Opening `boardsesh.db` a second time with equal options does not
open a second connection. Android's constructor finds the cached `NativeDatabase` and
hands the same instance back:

```kotlin
findCachedDatabase { it.databasePath == databasePath && it.openOptions == options
                     && !options.useNewConnection }?.let { it.addRef(); return@Constructor it }
```

expo-modules-core's `SharedObjectRegistry.add()` then registers that one native object
again under a fresh id, minting an independent C++ `NativeState` for the new JS
wrapper. `~NativeState` runs the releaser, so garbage-collecting **any** wrapper calls
`sharedObjectDidRelease()` → `ref.close()` → `mHybridData.resetNative()` on the
connection every other wrapper is still using. `NativeDatabase.kt` neither consults its
refcount nor sets `isClosed` there, so `maybeThrowForClosedDatabase` still waves the
next call through and `sqlite3_prepare_v2` dereferences a freed pointer.

Refcounting does not protect against this. #5300's retention pin keeps `sqlite3_close`
from running; it has nothing to say about reachability. iOS is unaffected —
`SharedObjectRegistry.swift` reuses the id and native state for a second registration,
and the iOS `NativeDatabase` does not override `sharedObjectDidRelease` — so this is an
Android-only parity gap, filed upstream. It is not patchable here: `patches/` is hashed
into the native fingerprint, so a patched fix could not reach the affected users by OTA.

**Prevention.** `db/connection-pin.ts` holds every wrapper for this file strongly for
the life of the process, so none can ever be collected. Four funnels feed it: the
provider's `onInit`, `DatabaseHandleLifecycle`'s effect, `initializeDatabase` (where
reassigning `latestDatabase` is what makes the previous wrapper collectable), and the
dev lock holder. Transaction connections are refused — `useNewConnection` bypasses the
cache, so their release is already correct and pinning them would leak one object per
offline write. The set is strong and never evicted on purpose; a weak container is the
bug, and the entry you evict may be the one whose collection kills the live connection.

This is ORTHOGONAL to the retraction machinery above. That is about liveness (never
hand a reader a closed connection); this is about reachability (never let a wrapper be
collected). Both are needed.

**Recovery.** `classifySqliteHandleError` (`@boardsesh/offline-sync`) tells the dead
shape apart from a lock — conjunctively, needing the expo-sqlite rejection frame AND
the `NullPointerException`, because a bare NPE is the most common native error there
is. Detection hangs off `reportError` via `db/dead-handle.ts`, a registration seam that
exists because error-reporting → connection → error-reporting would be a cycle.

Recovery retracts the handle synchronously first, which alone stops the storm, then
opens a replacement and retargets the existing init ladder onto it — so migrations, the
lock backoff and the single publish site are all reused. A chain epoch stops a ladder
parked in a retry gap from waking up and migrating the replacement a second time.

The replacement MUST be opened with `useNewConnection: true`. A plain re-open is served
the same dead instance: nothing closed it, so its refcount never reached zero and
`removeCachedDatabase` never evicted it. Draining the refcount by repeated `closeAsync`
was rejected — JS cannot read the count, so the stopping rule would be "call it until it
throws", and the throw is the bug being recovered from.

Because the provider never re-renders during a recovery, its context value still points
at the dead instance. Consumers that take their database from `useSQLiteContext()` must
therefore go through `useOfflineDatabase()` instead, which prefers the published handle
and falls back to the provider's. Writers still gate on `useOfflineSchemaReady()`; that
hook decides WHICH connection, not WHETHER.

Bounded at two recoveries per process, 30s apart. Telemetry: Sentry
`kind: 'sqlite-dead-handle'` with `phase: detected | reopened | failed`, and
`Offline SQLite Handle Recovered` in PostHog. Deliberately kept out of the
`sqlite-init` aggregate, whose `elapsedMs` distribution sizes the retry window and
would be corrupted by a mid-session failure that is not contention at all.

## What stays the same

| Component             | Status                                                                                                        |
| --------------------- | ------------------------------------------------------------------------------------------------------------- |
| `react-native-mmkv`   | KV preferences: active board, theme, onboarding, enabled boards list                                          |
| TanStack Query        | Data fetching + cache for both local SQLite and network-only data                                             |
| GraphQL subscriptions | Real-time party mode: queue sync, session events, wall confirm/disconnect                                     |
| `expo-secure-store`   | Auth tokens in iOS Keychain / Android Keystore                                                                |
| Backend GraphQL API   | Mostly unchanged. New sync pull queries + sync_deletions + idempotent mutations + addFavorite/removeFavorite. |
| Aurora sync daemon    | Unchanged. Picks up ticks without `aurora_id` and pushes to Aurora API.                                       |

## Board identity offline (why snapshots, not scope keys)

The board picker and My Boards get their list from `myBoards`, a network-only GraphQL
query. Offline the client's `networkMode: 'offlineFirst'` makes it PAUSE rather than
error, so both screens saw an empty list and told the user they had no boards (#3897).

The enabled-boards setting can't stand in for that list. A scope key is
`"boardType:layoutId:sizeId"` — it names a DOWNLOAD, not a board, and one download
serves every board the user has on that layout+size ("Marco's garage" and "Gym wall"
on the same Kilter Original 12x12 share one). It carries no `uuid`, `name`, `setIds`
or `angle`, and `uuid` is server-issued: `setActiveBoard`, `BoardProvider`, the BLE
wrapper and the board-presence subscription all key on it, so it can never be
synthesised from board-config.

So board identity is snapshotted at download time into one more MMKV settings key
(`offlineBoardsV1`, see `packages/mobile/src/settings/offline-boards.ts`) as a flat
list of `UserBoard`s deduped by `uuid` — never a scope-keyed map, which would hide one
of two boards sharing a scope. Reads run through a runtime shape guard so a card
written by an older build degrades (one fewer row) instead of crashing the picker, and
the list is cleared at sign-out because it carries the previous account's board names.

The picker offers a snapshot only when its scope is in `getDownloadedScopeKeys()` —
the honest "will actually serve climbs" signal — plus the active board unconditionally.

Card lifecycle, since no single event covers it:

- **Written** by `enableBoardsOffline` (the one download funnel) and refreshed from a
  live `myBoards` by `useRememberDownloadedBoards`, which remembers boards whose scope
  is in `syncEnabledBoards`. Deliberately not "or already downloaded": toggling
  "Available offline" off leaves the rows and checkpoint on disk so re-enabling
  resumes instantly, so a downloaded-keyed refresh would re-write the card the toggle
  just dropped.
- **Dropped per scope** (`forgetOfflineBoardScope`) when offline is turned off or the
  data is removed — the download is per scope, so every board sharing it loses its card.
- **Dropped per board** (`forgetOfflineBoard`) on delete and unfollow, and pruned
  against a **complete** `myBoards` (`hasMore === false`) for the deleted-on-another-
  device case. A card the backend no longer knows is worse than a stale row: activating
  it writes a dead `uuid` into `active-board-store` and board presence. `myBoards` pages
  at 20, which is why the prune refuses to run on a truncated page.

## Account lifecycle

On sign-out (`runSignedOutCleanup`, for the explicit, forced and expiry sign-outs alike):

1. Cancel any in-progress sync pull or mutation queue drain.
2. Delete the user data tables from SQLite (`USER_DATA_TABLES_TO_CLEAR` in `packages/mobile/src/db/connection.ts`: ticks, playlists, favourites, climbs saved for later, follows, `followed_author_snapshots`, `pending_mutations` and `spray_walls`), the spray walls' climbs, and the first-ascent names. Board reference data stays, so a 150-200MB download is not fetched again. The explicit sign-out deletes the downloads too.
3. Clear the TanStack Query cache.
4. Reset `syncEnabledBoards`, the `offlineBoardsV1` snapshots and the sync status, through `resetOfflineAccountSettings` in `packages/mobile/src/offline/account-boundary.ts` (board names must not survive into the next account on a shared device).
5. On new login, sync pull client fetches the new user's data (small, seconds).

The owner-stamp recovery in `OfflineSyncBridge` covers the account switches where no sign-out ran (a session that expired before launch, a keychain read that failed, a restored backup). It runs `wipePreviousAccountLocalData` from the same file: step 2 through `clearUserData`, then step 4 through the same `resetOfflineAccountSettings` the sign-out calls, so the two boundaries cannot drift apart. Last, it clears the owned-spray-wall pin record: the pin does not wait for the owner check, so it can record the signed-in account's own walls before the reset turns them off, and a recorded wall is never pinned again. Then the bridge re-stamps the database for the signed-in account. The downloaded catalogue rows and their checkpoints stay, so if the next account enables the same board, its download resumes instead of starting over (#6563). It does not clear the query cache.

The previous account's unfinished downloads close without an analytics event in that recovery. Their `Offline Board Download Started` was sent for an account that is no longer signed in, and every event from then on lands on the one that is, so the recovery clears their funnel markers (`forgetAbandonedDownloads`) instead of reporting them. It clears them before it empties `syncEnabledBoards`, and the launch sweep (`sweepDelistedDownloadTerminals`) reads the enabled list before the markers, so a sweep running alongside the recovery cannot report them either.

### Nothing is sent or pulled until the account owns the database (#6824)

The light signed-out launch (a session that expired while the app was closed) runs no wipe, so the previous account's outbox is still on disk when the next account signs in. `pending_mutations` has no owner column, and the server files a replayed write under the token that sends it: `saveTick` stores the tick under `ctx.userId`, and `SaveTickInput` carries no user. Until #6824 the bridge started the scheduler the moment the new account was authenticated, and the scheduler's first cycle drained the outbox before the owner check had even read the stored user id. A tick account A logged offline could land in account B's logbook. Three guards close it:

1. **The bridge waits for the owner claim.** `OfflineSyncBridge` starts the scheduler, the launch download sweep and the outbox recovery only once the owner check has answered `ok`, or has wiped the previous account's rows and written the new stamp. The claim is in memory and belongs to one sign-in: a sign-out drops it, and the next sign-in proves itself again. The claim takes the account from the token (`readSignedInAccount` in the adapter), never from `useStoredUserId`. That query never goes stale, and the bridge's own `useFollowedAuthors` reads it on the login screen. A claim built on it kept the login screen's answer: nothing on a fresh install or after a sign-out, so sync never started, or the lapsed account's id, so the wipe was skipped. The auth provider also resets that query on every sign-in, so its other readers see the new account straight away.
2. **The drainer checks the stamp itself.** `DrainOptions.getSignedInUserId` is required. Every drain reads the owner stamp after it captures the wipe epoch and sends only when the stamp names that account. The mobile adapter answers from the token in SecureStore, the same one `authenticatedFetch` attaches, fenced by the credential generation. It does not use `useStoredUserId`'s cached answer, which the keychain-unavailable branch can leave naming the previous account. This covers the drains the bridge does not start: a tick save's own `triggerSync`, a download tap, Sync issues → Retry, and the mutation hooks. A declined drain reads no row, so nothing is charged a retry or marked failed. A write queued before the stamp goes out on the first drain after it.
3. **The pull checks it too.** With `SyncOptions.requireOwnedDatabase`, which the adapter sets on the scheduler, `triggerSync` and `pullSync`, a cycle pulls only into a database stamped for its viewer. Otherwise the new account's rows would land beside the previous account's. Playlists carry no user column, so a later sign-in of that previous account would read them as its own.

It fails closed, and only where it has to. A claim that fails without deciding anything (the token or the stamp could not be read, the stamp write failed, credentials were still settling) runs again on the next foreground or reconnect, up to three times per sign-in, and is reported once (`claim-failed`) when those are spent. Two failures hold sync for the rest of the session instead. One is an owner wipe that throws (a locked database, #4314), because the previous account's rows are still on disk. The other is a token that names nobody, because nothing can ever match it. The bridge reports each once per reason (`op: owner-claim-hold`, no ids), and the adapter reports the first drain declined for another account's database (`kind: outbox-owner-hold`). Nothing about a hold is persisted, so the next launch runs the check from scratch. The cost: in a held session the climber's own offline writes queue but cannot be sent. Because the outbox has no owner column, the next launch's wipe removes them along with the previous account's writes. The owner wipe has always done this to writes queued before it ran; the hold makes that window a whole session.

**These wipes are the only local-data boundaries (#6545).** The explicit sign-out (`purgeLocalDataForSignOut`) deletes everything. The forced sign-outs and the owner-stamp recovery in `OfflineSyncBridge` run `clearUserData`, which keeps the downloaded catalogue and its checkpoints and deletes user data, the outbox, spray walls with their climbs, and the per-viewer first-ascent names on Boardsesh-authored climbs. Nothing else removes downloaded data: not a privacy change, a reconnect, a token refresh or a republished database handle. The app used to run a catalogue revalidation pass on every new token. It deleted other setters' published climbs and, with them, every board checkpoint and completion marker, so each weekly token refresh re-downloaded every board page by page, although the server sends those climbs to every device. Accepted trade-off: a climb or spray wall whose audience narrows stays on a phone that already downloaded it until that board is downloaded again.

## Usage telemetry

### Request generations and download recovery (#7987)

`Offline Board Download Lifecycle` observes requested scopes before SQLite or the
network admits any work. A dedicated non-reactive MMKV ledger retains a random
`requestId` through retries and cold launches. Disabling/removing a scope ends that
generation; re-enabling creates another. Each actual scope execution has an
`attemptId`, captured with the request before the pull's FIFO wait. Account resets
clear the ledger, and callbacks cannot update a different request or account.
Neither storage failures nor lifecycle reporters may interrupt synchronization.

Requested and deferred scopes are distinct from started work. A background
transition alone is not a pause: native DownloadTask can keep running. An attempt
that actually stops reports paused/deferred; snapshot errors and snapshot retry
exhaustion remain nonterminal while paging can recover. HTTP 416 remains an
unexpected HTTP failure, even though its bounded retry uses the transport ladder.
Completion follows the committed scope marker. A new request already covered by
that marker reports `completionSource: cached`; a previous attempt whose commit
outlived its event reports `recovered`. Legacy enabled scopes have recovered origin
and unknown request time; they never fabricate an original Requested event.

An interrupted pull can return after the phone is already online and active.
For example, a suspended transfer can reject after the app returns, or a cold
launch can temporarily lose the viewer lookup. If a board from that pull is
still enabled, the scheduler gives it one more cycle after 30 seconds. A normal
foreground, reconnect or manual cycle replaces that wake. The retry checks the
current selection, connectivity and account again, then follows the usual
ownership, checkpoint and snapshot cooldown rules. A second interruption waits
for a normal trigger. The interrupted cycle clears the spinner without advancing
`lastSyncedAt` or declaring the board complete.

Existing Started/Completed/Failed events retain their meanings and gain request
and attempt IDs where captured. Lifecycle terminal records are pruned; byte and
progress frames are not persisted. Events still pass through product analytics
consent, with no replay of events observed before consent. Delivery loss and
historical identity/generation gaps remain unknown outcomes, not failures. No
hardware identifier is introduced.

The snapshot-only transfer classifier recognizes the observed localized iOS
decode and Android connection signatures, without changing mutation replay
classification. HTTP 416 gets `reason: http-range` and `expected: false` on
both platforms. Expo Android can wrap `HTTP 416` twice as a download error.
The existing transport budget allows three attempts with cooldowns, then
falls back to paging. Known decode and connection interruptions remain
expected. Missing artifact files are distinguished without inferring the
cause of cache loss. Watermark refusal and the separate lock budget remain
in force.

Offline mode's whole value proposition is "you can still climb when the signal
can't". Until issue #4317 nothing in the telemetry could tell an offline-served
read apart from an online one, so that claim was unfalsifiable. This section is
the source of truth for the signals that fix it. They are mobile-only today (the
engine is shared, so a future web offline consumer would emit the same things).

### Durable write delivery evidence (#7988)

[Offline write delivery evidence](offline-write-delivery.md) defines the durable
queue-entry denominator, independent backend acceptance receipts and committed
local reconciliation proofs. These private first-party records survive restart,
use one opaque identity across retries, and publish aggregate age-censored results
without raw mutation or account IDs. They do not infer write success from
`Tick Logged`, an empty outbox or absent dead-letter events.

### The `connectivity` super property

`packages/mobile/src/lib/analytics-connectivity.ts` registers a PostHog super
property `connectivity: 'online' | 'offline'` at analytics startup and again on
every real network transition. PostHog stamps super properties onto events at
**capture** time, so every event the app sends — `$screen`, `Tick Logged`, the
offline download events — becomes segmentable by connectivity, retroactively and
for free.

Three things are worth knowing before trusting a number derived from it:

- **Offline-captured events do arrive.** The RN SDK persists its queue to disk
  (`persistence: 'file'` is the default), and `@posthog/core`'s flush only
  dequeues a batch when the failure was **not** a `PostHogFetchNetworkError` — a
  network failure leaves the batch in the queue. So events captured in airplane
  mode survive an app kill and flush on reconnect, still carrying the
  `connectivity: 'offline'` they were captured with. The queue is capped at 1000
  events with the oldest dropped, which is the reason the read signal below is a
  rollup rather than one event per read.
- **It is the store's `effectiveOffline`, not raw device connectivity.** Since #4862
  it mirrors the connectivity store (see "Backend reachability"), so `offline`
  also covers a confirmed backend outage and the Offline mode toggle. The
  companion super property `offline_reason` (`device_offline` /
  `backend_unreachable` / `offline_mode` / null) says which; filter on it before
  reading `connectivity: 'offline'` as "no signal". A genuinely-offline cold
  start can still stamp its first events `online` (the NetInfo seed is async), so
  device-offline numbers remain a floor.
- **It is re-registered after `analytics.reset()`.** PostHog's reset clears every
  super property and the client singleton is cached, so a sign-out would
  otherwise drop `connectivity` for the rest of the launch — the same trap
  `environment` and `$raw_user_agent` already document in `posthog-client.ts`.

### The offline-read signal

`connectivity` says whether the network was usable. It cannot say whether the
local database actually answered anything — "offline and browsing my downloaded
Kilter catalog" and "offline staring at an empty screen" look identical through
it, and that distinction _is_ the value proposition. So the interceptor emits a
second, narrower signal.

Every offline-served read funnels through `offlineAwareRequest()` in
`packages/mobile/src/lib/graphql/offline-request.ts`, which already knows which
lane it took. These terminal outcomes are worth measuring:

| Outcome                                    | Event                      | Lane / reason          |
| ------------------------------------------ | -------------------------- | ---------------------- |
| Offline, board downloaded, row found       | `Offline Read Served`      | `offline_local`        |
| Network threw, board downloaded, row found | `Offline Read Served`      | `network_error_local`  |
| Online, flag on, board downloaded          | `Offline Read Served`      | `online_local`         |
| Offline, board not downloaded              | `Offline Read Unavailable` | `board_not_downloaded` |
| Offline, board downloaded, filter gap      | `Offline Read Unavailable` | `filter_unsupported`   |
| Offline, no database handle                | `Offline Read Unavailable` | `local_db_unavailable` |
| Offline, user data unowned or incomplete    | `Offline Read Unavailable` | `user_data_unavailable` |

`network_error_local` is real offline value that `onlineManager` mislabels as
online (captive portal, dead gym-wifi upstream, cold-start seed race), so it
counts toward the north-star. `online_local` is the flag-on latency
optimization — it proves the local path is exercised but it is **not** offline
usage, and it is excluded from the north-star. Expect it to dominate the
breakdown once #4312 bakes the engine flag on.

The logbook, owned-playlist and favorite readers (#4352) use the same rollup. They are network-first online, so their local answers occupy offline or network-error lanes. Boardless playlist reads use `boardName: all`. Their user-data gate is independent of downloads; an ownership/completeness decline reports `user_data_unavailable`, while missing playlist-climb coverage reports `board_not_downloaded`.

Two labelling rules keep those buckets honest, and both are cases where the
obvious code books the wrong thing:

- **A local miss is never a served read.** Climb detail and the single-grade read
  treat a null row as a miss (`isLocalMiss`) and retry over the network while
  online. Offline there is no retry, so the null is returned as-is — and the
  caller gets exactly the nothing the empty fallback would have given, so it
  counts in no served lane. It gets no `Offline Read Unavailable` either: for the
  grade reads a null row is indistinguishable from a genuinely ungraded climb
  (MoonBoard, too few ascents), so counting it would put a number we can't verify
  on the gap tile.
- **In catalogue search, a missing download outranks the filter gap.** An unsupported filter run
  against a board that was never downloaded is reported as
  `board_not_downloaded`. Teaching SQLite every filter (#4002) would still serve
  that read nothing; only a download (#4318) would.

**These events are rolled up, not per-read.** Search and its count fire on every
keystroke, so a per-read event would be thousands per session — and PostHog's
offline queue holds 1000 events and drops the _oldest_ when full, so a chatty
read event captured offline would evict the ticks and screens sharing that
queue. `createOfflineUsageSignal` (`@boardsesh/offline-sync`, pure TS with `emit`
and `now` injected) counts reads per `(UTC epoch-day, lane, board)` and emits
only when the count crosses a rung of `[1, 10, 100]`:

- A suppressed read costs one integer compare, one `Map` lookup and one
  increment. No I/O, no persistence, no battery.
- Worst case for a pathological user is 3 lanes x 2 boards x 3 rungs = 18
  events/day; typical is one or two. A `maxEmitsPerDay` backstop (60) stops any
  future call site turning it into a firehose. Per day, not per process: a phone
  can keep the process resident for weeks, and a lifetime cap would eventually
  mute the north-star for the heaviest offline users.
- Rung 1 fires on the _first_ qualifying read, so the north-star can never be
  lost to an app kill. The deeper rungs only add depth.
- `readCount` is therefore the **rung**, never a raw counter, and the absence of
  a follow-up event means "fewer than the next rung", not "no more reads".
- `surface` (`search` / `climb_detail` / `grade`) is a descriptive prop of the
  read that crossed the rung, **not** part of the key — keying on it would
  roughly triple the volume for a breakdown nobody has asked for yet.
- The counter is in-memory and not persisted. A relaunch re-arms the day, which
  can double-count a user; harmless for a unique-users metric. It is **not**
  harmless across an account switch, so `resetOfflineUsageSignal()` runs on both
  sign-out paths in `auth-provider.tsx` — without it the next user's first
  offline day silently never fires.

### North-star

> **Weekly unique users who fire `Offline Read Served` with
> `lane in ('offline_local', 'network_error_local')`.**

Outage and offline-mode sessions report their own lanes, `backend_unreachable_local` and
`offline_mode_local` (#4862), so they neither inflate nor hide inside the no-signal north-star;
`Offline Read Unavailable` carries `connectivityReason` for the same split.

Supporting tiles, in the order they answer questions about it:

1. **Depth** — weekly unique users who crossed the 10-read rung (`readCount > 9`),
   same lane filter. Distinguishes "opened the app once with no signal" from
   "climbed a whole session off the local database". A rung count, not a median
   of per-user maxima: `readCount` only ever takes the ladder values, so a median
   over it would read as precision the rollup does not have.
2. **The gap** — weekly unique users on `Offline Read Unavailable`, broken down
   by `reason`. `board_not_downloaded` is the audience #4318's nudges exist to
   convert; `filter_unsupported` is #4002's. `local_db_unavailable` is neither —
   it means the database handle was missing (init retrying or wedged, #4313 /
   #4314), so those users may already have the board downloaded.
   `user_data_unavailable` also needs no download nudge: the owner stamp or
   complete user-data sync was missing.
3. **Conversion** — `Offline Board Download Completed` → `Offline Read Served`
   (offline lanes) over 30 days: of the people who downloaded a board, how many
   ever used it away from signal.
4. **Any activity offline** — weekly unique users on any event with
   `connectivity == 'offline'` **and `offline_reason == 'device_offline'`** (the
   property also covers backend outages and Offline mode since #4862). The loosest
   possible read of "did anyone use the app with no network", and the sanity
   check on the three above.

## Verification

### Offline tick flow

1. Put device in airplane mode.
2. Open a climb, record a tick.
3. Verify tick appears immediately in the logbook (TanStack Query invalidation).
4. Restore network. Wait for mutation queue to drain.
5. Verify tick appears in the web app's logbook.

### Server-to-mobile sync

1. Log a tick on another signed-in app client.
2. Trigger sync pull on mobile (pull-to-refresh or app foreground).
3. Verify the tick appears in the mobile logbook.

### Climb search performance

1. Download a Kilter snapshot with climbs and stats.
2. Run climb search with difficulty filter + quality sort.
3. Verify < 100ms on iPhone 13.

### Board selective sync

1. Enable Kilter for incremental sync. Verify checkpoint key is `board_climbs:kilter`.
2. Publish a climb from another app client. Trigger sync; verify it appears.
3. Enable Tension. Verify sync starts from its own snapshot watermark, not Kilter's checkpoint.
4. Disable Kilter sync. Add another climb. Verify it does NOT sync.
5. Browse Kilter climbs in airplane mode — downloaded data remains available.

### Mutation queue resilience

1. Create 10 ticks offline. Verify all appear in local SQLite.
2. Reconnect. Verify all 10 are pushed via GraphQL mutations.
3. Kill the app mid-push (after tick #5). Relaunch. Verify ticks #6-10 are pushed on retry (idempotent — #1-5 deduplicated via UUID).
4. Create a tick with a nonexistent `climb_uuid`. Verify it's moved to dead letter and subsequent mutations still process.
5. Verify dead-letter indicator appears in the UI.

### Timestamp collision (composite cursor)

1. Bulk-update 1000 `board_climb_stats` rows with the same timestamp (simulate Aurora sync).
2. Run sync pull with limit 500. Verify all 1000 rows are eventually fetched across two pages.
3. Verify no rows are silently skipped.

### Delete sync

1. Delete a tick on web. Verify `sync_deletions` trigger fires with correct `record_id` and `user_id`.
2. Delete a playlist (cascades to `playlist_climbs`). Verify both the playlist and its climbs appear in `sync_deletions`.
3. Sync pull on mobile. Verify both are removed from local SQLite.

### Schema migration

1. Add a column to `boardsesh_ticks` via Drizzle migration.
2. Deploy to Postgres. Pre-warmed DB is NOT rebuilt yet (simulates weekly lag).
3. Launch the app. Verify on-device migration adds the new column.
4. Sync pull returns rows with the new column. Verify they INSERT correctly.

## Discovery nudges (issue #4318)

4.4% of monthly actives had downloaded a board when the epic was opened, and 82%
of those stopped at one. The engine was not the problem — nothing in the app ever
_suggested_ a download. Before this, offline was reachable from exactly two
places: the per-row toggle on My Boards and a switch buried in More.

### Offline offers and prompt caps

The split matters more than the count.

**Prompts interrupt.** The user asked for something else and the app spoke
anyway, so they carry the full frequency machinery: a per-surface cooldown, a
lifetime cap, a cross-surface cooldown so two prompts can't stack, and a quiet
period after any acceptance.

| Surface        | Where                           | Caps                                                       |
| -------------- | ------------------------------- | ---------------------------------------------------------- |
| `post_session` | `app/(tabs)/record/summary.tsx` | 14d cooldown, max 3 lifetime, 72h global, 30d after accept |

**Affordances don't.** They live inside a screen the user chose to open, usually
in place of a dead end. Capping them would mean the empty state this set out to
fix reverts to a dead end — possibly the day after an unrelated prompt. They are
bounded by eligibility and dismiss-forever only.

| Surface      | Where                                                         |
| ------------ | ------------------------------------------------------------- |
| `no_catalog` | boards-picker `isLocalOnly` empty state + a new climbs branch |
| `board_card` | Download for offline in a Your Boards card menu (⋯ or hold)   |
| `whats_new`  | curated card pinned above the generated changelog timeline    |
| `onboarding` | size dialog after choosing the first board                  |
| `similar_climbs` | expanded Similar Climbs section in Play                 |
| `hold_heatmap` | heatmap download line                                     |

### Arming is not downloading

`useBoardDownloads` exposes two actions, and the difference is a bug fix, not a
convenience:

- `enableBoardsOffline` — enable + `triggerSync`. Only from surfaces that are
  genuinely online.
- `armBoardsOffline` — enable, **no cycle**. From every surface that can fire
  offline.

`onlineManager.isOnline()` is TRUE on captive-portal wifi, so `triggerSync`'s own
guard does not short-circuit there: the cycle runs, every request fails, and
`recordRetryableBootstrapFailure` spends one of the two `MAX_BOOTSTRAP_ATTEMPTS`.
Two taps of an offline CTA and that scope is pinned to the multi-minute paged
crawl (#4313). Nothing is lost by waiting — the scheduler's `subscribeConnectivity`
trigger runs a cycle the moment the device reconnects, reading the latest
`syncEnabledBoards`.

The user-visible consequence: an accepted offline nudge is a promise, not a
download. The copy and the toast say so, and `Offline Nudge Accepted` carries
`armedOnly: true` — without it the funnel reads as accepts that never downloaded.

### Eligibility

`shouldShowNudge` (pure, `src/lib/offline-nudges/nudge-policy.ts`) gates on
`boardDownloadState() !== 'off'`, i.e. on `syncEnabledBoards` — **not** on
"absent from `downloadedScopeKeys`". An offline arm leaves the scope `'pending'`,
which satisfies the naive gate, so the nudge would re-prompt for the board it
just armed. `autoOfflineBoards` suppresses everything (that user downloads
everything already), and screenshot mode suppresses everything so App Store
captures never sprout nudge cards.

### Events

The [offline offer funnel](offline-offer-funnel.md) describes the impression rule,
the unique-person query and the link to requested, deferred and resolved boards.
The existing cooldown and dismissal settings stay in `offlineNudgeStateV1`.

### Flag ramp

Retired. The nudges shipped behind `offline-discovery-nudges`; the flag and its
`useOfflineNudgesEnabled` gate were deleted rather than left parked at 0%. Every
surface now carries only the platform check `useOfflineDownloadsEnabled` — the
same gate `board_card` always had on its own, native offline availability.

Keep watching `Offline Nudge Accepted` against the completed / failed split per
board type: nudging someone into a download that takes minutes is a worse first
impression than not nudging at all.

### Hand-off to #3621 (sign-out wipe)

`offlineNudgeStateV1` must be added to the logout wipe. A stale key across
accounts on a shared device silently suppresses every nudge for the next user.
`__resetNudgeStateCacheForTests` in `nudge-storage.ts` is the in-memory half.
### Download activity on mobile

The pull client emits `SyncProgress.download` for the whole scope: preparation,
wire download, unpacking, grade import and the final catch-up. Mobile retains
each scope's greatest percentage across interrupted cycles. Unknown totals stay
indeterminate; page counts can still advance without a percentage.

`download-activity-store` narrows engine frames to phase, rounded percentage,
row counts, queue counts and lifecycle changes. My Boards reads that store and
revision-only sync metadata; other rows stay memoized while one board advances.
With the `long-tasks` flag off, a root `OfflineDownloadPill` opens My Boards and
reports queued scopes. With it on, the pill isn't there and reserves no height,
and its tap event isn't sent: Home and the Activity sheet show the download
([long-running tasks](../mobile/long-running-tasks.md)). The rest of this section
on the pill is about the flag off. The next
waiting board appears immediately when the displayed board completes or is
removed; the last completion remains visible for three seconds. It hides on board/play routes, during managed
sheets (including dismissal), and in screenshot mode. Connectivity and download
overlays publish independent measured heights so content and toasts clear both.

A requested scope queued behind automatic work can hold the screen awake under
the existing foreground, stale-progress and ten-minute limits. Automatic work
alone does not acquire that lock. The row's hint appears only while the lock is
active for a requested download. Indicator taps emit
`Offline Download Indicator Tapped` with the scope and phase.

Progress frames include the pending scope keys, so automatic work and new taps
are counted once and removals update the queue immediately. The activity store
preserves request order before the first engine frame, filters disabled scopes,
and fences old-account callbacks after a reset. Re-enabling an already-complete
cached board settles its indicator through the existing completion-marker check,
without requiring another download-completed event.

These progress and transfer changes use the existing single-cursor sync and
snapshot compatibility rules. They introduce no privacy-event subscription, and
the app has had no catalogue revalidation path since #6545.


### Download progress and faster retry (#6653)

Snapshot-backed downloads fetch omitted authorized content once before ordinary
delta sync, as described in `docs/data/board-snapshots.md`. Paged finishing has no known
denominator: it reports an indeterminate bar and the number of processed items
instead of remaining at 98%. Completion is published only after committed tails.

The floating download card (only with `long-tasks` off) has a Hide control in active, waiting, failed, and
completed states. Hiding changes only `offlineDownloadIndicatorHidden`, a
persisted preference; My Boards keeps its progress and the download continues.
Progress frames, queued-board promotion, and reopening do not restore the card.
A person starting or retrying a download clears the preference. An unfinished
board that already imported a snapshot can also offer the existing faster-retry
confirmation, preserving completed boards and the imported-watermark guard.


Simulator evidence for the reported MoonBoard layout 5 / size 1 at 40°:

| Before | After |
| --- | --- |
| ![Download remains at 98 percent during repeated grade paging](images/issue-6653-before.png) | ![Download shows live processed items and an accessible Hide control](images/issue-6653-after.png) |

An explicit faster retry yields an active crawl after its current committed page,
then releases the scheduler so the queued verified-snapshot retry can begin. A
retry arriving on the final page is checked inside the completion transaction.
Already-attempted retries with no artifact still use ordinary paging.


The feedback keyboard report did not reproduce on the current iOS branch: the
existing sheet expands on focus and keeps multiline text and its submit control
above the keyboard. [Simulator capture](images/issue-6653-feedback-keyboard.png).
The unsent-report discard confirmation also remains reachable; no report was
submitted. Android keyboard behavior remains a device QA check.


The iOS faster-retry check used a backed-up simulator-only unfinished-checkpoint
fixture after the original crawl had completed. No climbs or queued writes were
removed. The retry imported 695,445 grade rows from the verified artifact, then
pulled zero grade rows in its final catch-up (715 ms). Both snapshot transfers
took under one second; these phase timings are not an end-to-end benchmark.
A completion marker was committed, all 59,594 local climbs remained, and My Boards
showed the board available offline. Hiding persisted through relaunch while an
unfinished checkpoint kept advancing. With Offline mode enabled, a cold launch
still displayed the downloaded MoonBoard climbs:
[cold-start simulator capture](images/issue-6653-offline-cold-start.png).

## Personal climb opinions

The account pull requests `syncClimbOpinions` alongside `climbOpinionReadsEnabled`. Each row describes one climb at one angle. A decision timestamp without a value means the climber withdrew that field. A completed, enabled pull makes an empty opinion authoritative too. A disabled or older server uses the legacy logbook view.

Quick Tick reads the current account's cache and pending edits. Manual changes to stars and grade stay independent through angle changes, late responses and retries. Editing a locally stored tick while disconnected queues that edit behind any earlier write for the same tick. A tick absent from the local logbook needs a connection to edit.

SQLite keeps the server result in `board_climb_ratings`. The `pending_climb_opinions` view reads each field's last queued edit, including withdrawals on a move. The `local_climb_opinions` view combines those edits with the server result for downloaded searches and logbook reads. When a write leaves the pending queue, the latest downloaded decision reappears without waiting for a second delivery. Historical stars and grade stay on each tick.

Direct edits and deletes capture the original angle, then refresh the affected opinions after success. Outbox delivery refreshes edited votes and both sides of a move before acknowledgement. Each refresh checks the account and credential generation again under the SQLite write lock. If the follow-up request fails, the next pull repairs the mirror. A failed refresh cannot turn an accepted tick into a rejected one.

Targeted reads and incremental pulls compare the same UTC row timestamp to microsecond precision. A late response cannot roll back a newer vote or provider unlink. A previous server without row revisions falls back to field timestamps.

When an offline first send reaches an ungraded spray project, the server may require a grade. The outbox marks that rejection and restores a missing local tick from its queued create. The owner sees the oldest such entry in Logbook and can correct it without creating another tick. The retry keeps the original star decision time in `qualityOpinionAt` unless the climber deliberately edits those stars. If an older server rejects that field, the retry keeps the historical stars and leaves the current rating untouched.

A rejected edit pauses its dependent edits on the same tick. A definitive validation failure restores the last local snapshot when available and rewinds only the tick cursor. The next pull recovers remote edits that arrived while the local write was pending. A grade-required first send stays visible for correction. Other ticks can still sync. When the server reports `TICK_BOARD_INCOMPATIBLE` or `TICK_BOARD_UNAVAILABLE`, choose a compatible board or clear that selection in Logbook. Saving replaces the invalid fields on the rejected edit, resumes dependent edits in order, then sends the correction. A change to just one opinion keeps the other field’s decision time. After a transport failure exhausts retries, use **Retry** before editing again. An update to a tick already deleted on the server is acknowledged so the remaining queue can drain.

Downloaded spray climbs count a local send at the same angle after a restart. A rejected send stays available for correction and does not count as the first ascent. Losing local coverage resets the opinion mode so historical grades remain visible until an enabled pull completes.

When correcting a rejected move, a queued note inherits the repaired angle. A later deliberate angle change keeps its destination and vote time. The last correction runs after the queued edits, so an intermediate move cannot clear a vote at the final destination. Rejected spray sends use the original status and angle to distinguish a failed conversion from an edit to a confirmed send. A parked edit has never reached the server and cannot cancel a confirmed send.

The SQLite views and nullable `mutation_group_uuid` column keep schema version 16. Only a server-confirmed group can expand one local edit to other tick UUIDs. Installation rewinds only the tick and opinion cursors once so existing retired climb IDs pick up canonical keys. The outbox, tick UUIDs and downloaded rows stay in place. Deleting the owner stamp clears the cache and cursors even on a previous bundle. See the [migration and rollback guide](climb-opinions.md).

## Tables an older server may not serve

One unknown field makes GraphQL refuse the whole document, and one failed table ends the pull. A phone can run a new table before its server knows it: the app updates over the air, and the server can be rolled back. `optionalOnServer` in `table-config.ts` marks such a user table. "Cannot query field" for its query skips that table, leaves its checkpoint alone and lets the rest of the pull finish (`sync/optional-tables.ts`). Any other error still ends the pull.

`optionalOnServer.coverage` names the marker that says whether the phone's copy may be read: `read` once a pull has reached the end of the table, `off` when the server does not serve it, absent before either. `user_data_complete` cannot stand in for it, because phones hold that from before the table existed. Losing deletion coverage and signing out clear the marker. `isTableCovered` reads it.

| Table | Marker |
| --- | --- |
| `board_climb_ratings` | `checkpoint:climb-opinions-mode` |

## Columns added without a new schema version

Raising the schema version locks the previous stable bundle out of its logbook and outbox after an OTA rollback. A column that bundle can ignore is added by `src/db/late-columns.ts` instead, at every start, when it is missing. The table's checkpoint goes with it once, so the next pull fills the column on the rows already on the phone.

| Table | Column | What it holds |
| --- | --- | --- |
| `boardsesh_ticks` | `mutation_group_uuid` | The edit a server-confirmed group belongs to |
| `user_favorites` | `canonical_climb_uuid` | The climb the server shows for a duplicate |
| `user_favorites` | `is_own_write` | 1 on a row this phone wrote and has not pulled since, 2 on one that was there before the column. The first pull that reads every favorite drops the 2s it did not bring |

Why favorites need the last two is in [Climb later](../product/climb-later.md#on-the-phone).
