# Background workers

The queue foundation shipped through #5587 (superseding the unmerged #5547).
J01 (#5614, epic #5613) adds an independent backend worker entry point and
durable attempt/settlement infrastructure. PR-1 of #5800 adds the family
registry: every job names a family, and the worker dispatches on it.
`worker-probe` is served by every role. PR-B1 of #5800 adds the first three
batch families, PR-B2 the two weekly MoonBoard estimate families and PR-B3
the similar-climbs refresh (below); every family runs by default and
`BATCH_FAMILIES_DISABLED` switches one off. Snapshot publishing completed its ownership cutover
on September 30 (#5912); its Actions schedules are retired and only a gated R2 rehearsal remains.
The four nightly refresh families cut over in #5939: their workflows lost `schedule:` and stay
dispatchable for backfills and dry runs. The two weekly MoonBoard estimate workflows lost their
schedules too and are manual fallbacks. PR-2 adds the first-link and "Sync now" provider
syncs; PR-3 the routine provider cycle, the board-wide catalog and location
syncs, and the stats self-heal (see "Routine provider sync"). These families run
by default, so the Aurora and Kilter daemons must stay off (`SYNC_DAEMON_DISABLED=true`,
see "Routine cutover"). To hand routine syncs back to the daemons, list the five
routine families in `BATCH_FAMILIES_DISABLED` first.

## Placement and connection budget

| Role | VM | Active jobs | Application / queue pools |
| --- | --- | --- | --- |
| `interactive-import` | General: 4 vCPU / 8 GiB | 1 | 2 / 1 |
| `routine-provider` | General | 1 | 2 / 1 |
| `maintenance-delivery` | General | 1 | 2 / 1 |
| `batch` | Separate: 4 vCPU / 8 GiB | 1 | 2 / 1 |

This adds at most 12 connections, excluding the existing backend and detector.
Each process consumes only its registered queue, one fetched job at a time.
Role allowlists are enforced in code; pg-boss table DML grants are shared and
are **not SQL-level isolation between queue names**. Adding a family requires
reviewing both its data grants and its role's total concurrency budget.

## Runtime and owner contract

`node --import tsx packages/backend/src/workers/index.ts` starts the worker,
without importing the HTTP/WebSocket server, Redis event bus or mobile code.

Set `WORKER_ROLE`, `DATABASE_URL` and optionally `HEALTH_PORT` (9090). The fixed
budget is `DB_POOL_MAX=2`, `PGBOSS_POOL_SIZE=1`, `WORKER_CONCURRENCY=1`; incompatible
values fail startup. Pools are configured before dynamic handler imports.
`READ_REPLICA_URL` is rejected. `WORKER_PAUSED` defaults to `true`; only the
literal `false` enables consumption. A connected paused worker is healthy and
reports its paused state separately. A paused worker also skips the
provider-secret check below that would otherwise refuse to start it, warning
once with the missing env var names instead and reporting
`providerSecretsReady: false` on `/health`. `ROUTINE_CYCLE_MAX_CREDENTIALS` and
`ROUTINE_CYCLE_BUDGET_MS` (see "Routine provider sync") are validated at startup
for every role; an invalid value fails startup.

Both drivers check the actual writable primary. Remote URLs require
`sslmode=verify-full`, disallow conflicting/overriding connection parameters,
and reject TLS verification bypass. For a private CA, mount the public CA file
read-only and set `NODE_EXTRA_CA_CERTS` before Node starts. Never mount its
private key. Recreate containers after CA changes. Verify both drivers reject
untrusted and wrong-host certificates before production enablement.

The worker refuses superuser/role-management/database-creation privileges and
schema CREATE rights; it also verifies ledger DML and refuses any login that can
DELETE ledger rows, which is how the backend runtime login (CRUD on every
application table, no CREATE) fails closed instead of passing as a worker. Queue startup disables
migration, scheduling, supervision and index DDL. The backend retains pg-boss
supervision and the singleton, once-per-minute reconciliation schedule, so
homelab availability is not required for detecting failed or expired work.

Operators pre-provision dedicated logins, then run the existing deployment
migrator with `MIGRATION_WORKER_ROLES`, a comma list of `<worker-role>=<login>`
entries:

```sh
MIGRATION_WORKER_ROLES=interactive-import=boardsesh_worker_interactive_import,routine-provider=boardsesh_worker_routine_provider,maintenance-delivery=boardsesh_worker_maintenance_delivery,batch=boardsesh_worker_batch
```

The owner pre-creates queues (below) and grants every listed login pg-boss DML
plus SELECT/INSERT/UPDATE on `background_job_runs`. A `<worker-role>=` prefix
adds that role's data grants from `WORKER_ROLE_DATA_GRANTS` in
`packages/db/src/job-queue-schema.ts`, plus USAGE on the sequences behind
those tables; a bare login gets the queue and ledger only. The lists are
authoritative: the migrator revokes a login's `public` table and sequence
grants before granting, so a table removed from a list (or a login moved to a
bare entry) loses its grant on the next migration. Each login's revoke and
grants run as one `DO` block, a single transaction, so a migration during a
running job never leaves the login with nothing. A worker login may not be the
runtime or detector login; the migrator refuses it. The `batch` data grants are
listed under "Batch families", the provider roles' below. Runtime users must
never be migration owners. The existing runtime and detector grant contracts
remain supported.

### Default-off batch identity delegation

`CURRENT_STORE_BATCH_SYSTEM_USERS_MODE` defaults to `legacy`. Independently
opting the backend and batch worker into `backend-staging` delegates only the
recommendations and hold-classifier system-account writes to the backend. The
worker needs `CURRENT_STORE_BATCH_SYSTEM_USERS_ORIGIN` and the dedicated
`CURRENT_STORE_BATCH_SYSTEM_USERS_RPC_SECRET`; the backend also needs the
existing projection/writer-epoch authority configuration. Do not give the
worker a human auth RPC secret, backend database login or auth-foundation grants.

The machine HTTP call runs before the worker's data transactions. The backend
owns the actual run/pg-boss fence and identity/reservation transaction together;
stale, expired, malformed or unavailable commands cannot fall back to a worker
INSERT. The original initial ensure transaction and classifier dry-run/no-shadow
condition are preserved. Later failed batches retain a committed owner.

The direct recommendations/hold-features scripts reject this staging mode before
opening their database. Use the existing queue operator to obtain a real attempt;
do not invent a token or use the worker secret for an unqueued manual operation.
Their legacy mode remains unchanged. Location-sync ownership, seed/operator
writers, deployed grants and trustworthy queue provenance are separate gates.
The existing worker user-INSERT grants are deliberately not removed in this
compatibility slice: an enforced software manifest is not an old-writer fence.

Location sync still uses its existing fixed-owner writer. The
[shared transaction preparation](../auth/better-auth-location-batch-preparation.md)
retains each whole-gym batch and direct caller's existing commit behavior.
Optional SQL checkpoints are cooperative checks, not running-query cancellation
or a new transaction guarantee. Compound backend adoption remains separate
because fixed-owner user locks must be ordered with every content-transfer and
legacy location writer.

See [the identity contract](../auth/better-auth-batch-system-users.md)
before any rollout. No production mode/grant change is authorized by this note.

### A new worker image can start before the migrator has run

A push to `main` starts two workflows that do not wait for each other:

| Workflow | What it does | When the new code is live |
| --- | --- | --- |
| `background-worker-image.yml` | builds the worker image, then `dispatch-homelab` tells the homelab to deploy that digest | as soon as one image build finishes |
| `production-deploy.yml` | builds the web and backend images, then `migrate` (migrations, then `initializeJobQueueSchema` with `MIGRATION_WORKER_ROLES`), then the deploys | `migrate` needs both image builds and runs under the Production environment, where a run can sit parked |

So the worker can win, and with one build against two it is the likelier
side. A worker job that reads a column the same push
adds, or needs a grant the same push adds, fails with `column does not exist`
or `permission denied` from the homelab deploy until `migrate` finishes. The
job's own retry and its next schedule slot recover it; nothing is written wrong
in between. If the production run is parked, the gap lasts as long as the park.

To keep that gap at zero, ship the schema and the grant one merge ahead of the
code that needs them:

1. the PR that adds a column also adds it to every column-level grant list in
   `WORKER_ROLE_DATA_GRANTS` whose role will read it. The migrator creates the
   column and applies the grants in the same run, in that order;
2. the PR whose worker code reads the column merges after that deploy is done.

The climb revision columns (#6023) are the worked example. Migration 0252 added
`boardsesh_ticks.climb_revision` and `board_climbs.holds_revision_number`; the
recompute that `climb-stats-self-heal` runs as `maintenance-delivery` started
reading both one PR later, and that role holds column grants. The two columns
belong in `CLIMB_STATS_SELF_HEAL_GRANTS` from the PR that carries 0252.

The same order applies in reverse. The recompute stopped reading both columns
when the holds-epoch rule was removed, and the two grants stay in the list: a
worker image from before the removal still reads them, and the migrator
re-applies the list on every deploy. They go in the PR that drops the columns,
after every worker runs the newer code.

A role with a whole-table grant (`batch` on `board_climbs`, the provider roles)
needs no grant change for a new column, but its jobs still hit the
missing-column half of this if they select it before `migrate` has run.

Both recompute roles read `climb_community_status` and `board_difficulty_grades`
for the spray climbers'-vote grade (#5971, `RECOMPUTE_VOTE_GRADE_GRANTS`). The
recompute names those tables only in a statement that holds a spray key, so a
Kilter or Aurora recompute does not need the grant, and a worker that starts
before `migrate` keeps syncing those boards; only a spray recompute waits for
the grant.

`interactive-import` and `routine-provider` share the provider sync list
(`PROVIDER_SYNC_GRANTS` in `packages/db/src/provider-sync-grants.ts`):

| Grant | Tables |
| --- | --- |
| SELECT, UPDATE | `aurora_credentials`, `provider_sync_controls` |
| SELECT | `users (id, name)`, `user_profiles (user_id, display_name)`, `user_board_mappings`, `board_climb_aliases`, `climb_community_status (board_type, climb_uuid, angle, community_grade)`, `board_difficulty_grades (board_type, difficulty, boulder_name)`, `user_deleted_upstream_playlists`, `user_deleted_upstream_ticks` |
| SELECT, INSERT, UPDATE, DELETE | `boardsesh_ticks`, `logbook_sync_skips`, `board_users`, `board_walls`, `board_climbs`, `board_tags`, `board_circuits`, `board_user_syncs`, `board_climb_stats`, `board_climb_ratings`, `playlists`, `playlist_climbs`, `playlist_ownership`, `climb_stats_recompute_pending` |
| INSERT | `sync_deletions` (the `boardsesh_ticks` and `playlist*` delete triggers write it as the caller) |
| SELECT, INSERT | `user_logbook_imports (user_id, board_type, first_imported_at)`, the brand's first-import time ([logbook-import-onboarding.md](../product/logbook-import-onboarding.md#when-the-first-imported-tick-landed)) |
| UPDATE | `user_logbook_imports (first_imported_at, updated_at)`, written only where unset |
| session grouping (`INFERRED_SESSION_GRANTS`) | `board_sessions` (SELECT `id, origin, anchor_tick_id, user_edited, is_public`; INSERT; DELETE; UPDATE `started_at, ended_at, last_activity, is_public`), `board_session_participants (session_id, user_id)` SELECT, `resource_privacy` and `resource_grants` SELECT, INSERT and UPDATE of the policy columns, `user_profiles (is_private, default_session_audience)` SELECT, `content_privacy` SELECT, INSERT, UPDATE, `comments` and `votes` SELECT, UPDATE `entity_id`, DELETE, `vote_counts` SELECT, INSERT, UPDATE, DELETE (the votes trigger runs as the caller), `feed_items (entity_type, entity_id, created_at)` SELECT |

It is proven, not trusted: `services/__tests__/job-queue-roles.test.ts` runs a
whole Aurora user sync (every applier branch) as a NOLOGIN role holding only
these grants. A table the appliers start writing fails that test first.
`services/__tests__/job-queue-roles-sessions.test.ts` does the same for the
session grouping the user syncs run after each flush or page
([inferred-sessions.md](../data/inferred-sessions.md#rollout)).

The user syncs group what they import into sessions only when the worker
environment sets `INFERRED_SESSIONS_ENABLED=true`, the same switch the backend
reads. Without it they write ticks with no session, as before.

`routine-provider` adds what the board-wide families write
(`ROUTINE_PROVIDER_EXTRA_GRANTS`):

| Grant | Tables |
| --- | --- |
| SELECT, INSERT, UPDATE | `board_products`, `board_sets`, `board_product_sizes`, `board_holes`, `board_layouts`, `board_placement_roles`, `board_leds`, `board_placements`, `board_product_sizes_layouts_sets`, `board_beta_links`, `board_attempts`, `board_kits`, `board_shared_syncs`, `board_layout_aliases`, `board_climb_ingest_skips`, `gyms`, `user_boards`, `location_sync_gym_sources`, `kilter_wall_sources` |
| SELECT, INSERT, UPDATE, DELETE | `board_climb_aliases` (Kilter's folded aliases and the deletions that drop them), `board_climb_holds` (atomic hold replacement on Kilter edits and draft publication) |
| SELECT, INSERT | `board_climb_stats_history`, `notifications` |
| SELECT | `setter_follows`, `user_follows`, `gym_claims`, `gym_members`, `gym_follows`, `comments (entity_id, entity_type, deleted_at)`, `kilter_aurora_benchmarks` |
| SELECT | `board_difficulty_grades (route_name, is_listed)` for the Quantum reference upsert |
| INSERT | `board_difficulty_grades (board_type, difficulty, boulder_name, route_name, is_listed)` |
| UPDATE | `board_difficulty_grades (boulder_name, route_name, is_listed)` |
| INSERT | `provider_sync_controls` (a control row for a credential linked before rows existed), `users (id, name, email, emailVerified, image, created_at, updated_at)` (the system user that owns public catalog boards; none of it readable) |

`maintenance-delivery` gets the grants `climb-stats-self-heal` needs
(`CLIMB_STATS_SELF_HEAL_GRANTS`), plus the narrowly selected export fields
(`USER_DATA_EXPORT_GRANTS`) and the spray wall art grants (below):

| Grant | Tables |
| --- | --- |
| SELECT | `board_climb_ratings (board_type, climb_uuid, angle, rating, rating_updated_at, rating_origin, difficulty, difficulty_updated_at, difficulty_origin, kilter_detached_at)` for the aggregate repair after opinion cutover |
| SELECT | `boardsesh_ticks (id, user_id, board_type, climb_uuid, angle, status, origin, quality, difficulty, climbed_at, updated_at, kilter_id, kilter_synced_at, kilter_detached_at, climb_revision)`, `board_climbs (uuid, board_type, user_id, holds_revision_number)`, `users (id, name)`, `user_profiles (user_id, display_name)`, `climb_community_status (board_type, climb_uuid, angle, community_grade)`, `board_difficulty_grades (board_type, difficulty, boulder_name)` |
| SELECT, INSERT, UPDATE | `board_climb_stats` |
| SELECT, INSERT, UPDATE, DELETE | `climb_stats_recompute_pending` (UPDATE because the drain reads it `FOR UPDATE SKIP LOCKED`; INSERT because every recompute batch first upserts a marker per key to hold its lock) |

The export family adds SELECT on account email/creation date, tick notes and
other archived climbing fields, authored climb frames/drafts, aliases, grade
labels, favorites, climb later saves, and owned-playlist collections. Private offline delivery
evidence adds SELECT only on its owner predicate and archived identity, queue
state, acceptance/rejection and reconciliation timestamps. Operation binding
hashes and the remaining receipt metadata stay unreadable; receipts remain
unwritable by this worker. It adds no credential access or application-table
writes. The list in `packages/db/src/user-data-export-grants.ts`
is authoritative and a restricted-role export test proves it. Supply this
worker with `PRIVATE_*` storage configuration before the backend deploys with
`user-data-export` running (hold it in `BATCH_FAMILIES_DISABLED` until then). See [user-data-exports.md](../product/user-data-exports.md).

`spray-wall-art` (`SPRAY_WALL_ART_GRANTS`) renders a spray wall version's
generated looks. It reads `spray_walls (id, board_uuid, reference_width,
reference_height, deleted_at)`, `spray_wall_versions (id, wall_id,
version_number, status, photo_key, photo_width, photo_height, anchors,
homography, art)` and the whole of `spray_wall_holds` (geometry only), and its
one write is `UPDATE (art)` on `spray_wall_versions`. No owner, visibility or
public-copy column: the backend decides who may see the art, the job only makes
it. It needs the same `PRIVATE_*` storage configuration as the export; the
restricted-role proof is `src/__tests__/spray-wall-art-jobs.test.ts`. See
[spray-walls.md](../product/spray-walls.md), "Generated wall looks".

`reclaim-logbook-snapshots` (`LOGBOOK_SNAPSHOT_RECLAIM_GRANTS`) deletes partner
logbook snapshots past their expiry, every 15 minutes (`2,17,32,47 * * * *`), at
most 200 batches a run of up to 100 snapshots and 500 chunks each.
It reads only `logbook_snapshots (id, expires_at)` and
the key columns `(snapshot_id, chunk_index)` of both `logbook_snapshot_chunks`
and `logbook_snapshot_session_chunks`, and holds `UPDATE
(expires_at)` only because `FOR UPDATE SKIP LOCKED` needs an UPDATE grant. It
can never read a chunk's ticks or session IDs, or which connection a snapshot
belongs to. Expiry is enforced at read time, so the job only reclaims storage:
it can be late without any client noticing. The restricted-role proof is
`services/__tests__/job-queue-roles-routine.test.ts`. See
[integration-platform.md](../integrations/integration-platform.md), "Complete bootstrap and
transition".

`prune-logbook-changes` (`LOGBOOK_CHANGE_PRUNE_GRANTS`) deletes partner logbook
tick and session feed rows (`logbook_changes` and `logbook_session_changes`)
older than 90 days, once a day at 03:53 UTC
(`53 3 * * *`), and moves the feed's retention watermark over them
(`services/logbook-prune.ts`). It reads only `(seq, txid, created_at)` from both
change tables and `logbook_change_watermark (id, pruned_through_txid,
pruned_through_seq)`, deletes change rows, and updates only `pruned_through_*`
and `updated_at`. It holds `UPDATE (created_at)` only because `FOR UPDATE SKIP
LOCKED` needs an UPDATE grant. It can never read whose logbook a row belongs to,
which tick or session it names, a session hint's removal flag, or the feed
generation. The restricted-role proof is
`services/__tests__/job-queue-roles-routine.test.ts`; the correctness tests are
`src/__tests__/logbook-prune.test.ts`. See
[integration-platform.md](../integrations/integration-platform.md), "Retention, cursor
validity and moving the database".

How a run works, and what it costs:

- **The walk** is an unfenced read up the primary key from the oldest row, 500
  rows at a time, with a 120 s statement timeout and no row locks. It stops at
  the first row younger than 90 days, or whose transaction is not yet below the
  feed's transaction horizon. It uses the primary key, not the BRIN index on
  `created_at`: rows leave from the head of the table, VACUUM gives those pages
  to new rows, and a BRIN range only ever widens. Measured on PostgreSQL 15
  against 1.8M synthetic rows (90 days at 20,000 a day, 231 MB heap; production
  writes more, see below): after 30
  days of deletions and page reuse, a BRIN scan for one day's 20,000 old rows
  read 10,311 of 29,509 heap pages, against 459 on the fresh table. After a full
  90-day cycle it would read all of them. One 500-row step of the walk reads
  about 17 pages.
- **Each delete** is one fenced transaction of at most 500 rows, with a 5 s
  statement timeout, a 1 s lock timeout and a 10 s idle-in-transaction timeout
  (the walk has the same idle timeout). A worker that freezes mid-batch holds a
  transaction id, and with it every partner's feed horizon, for at most 10 s. It checks both conditions again,
  claims its rows `FOR UPDATE SKIP LOCKED` (a row an account deletion holds is
  skipped, never waited for), deletes them, and raises the watermark to the last
  position it deleted. It never lowers the watermark. Measured: 5,520 buffer hits
  and 10 pages dirtied for 500 rows, 1.5 ms warm. It takes row locks on the rows
  it deletes and on the one watermark row, and no table lock stronger than ROW
  EXCLUSIVE, so tick writes and feed reads never wait for it.
- **A day's run.** Production writes about 674 change rows every 30 minutes
  (November 2026), about 32,000 a day, so 90 days is about 2.9M rows. A day's
  run is then about 65 batches; 40 batches took 46 ms warm on the synthetic
  table. The first walk of a run also steps over every index entry that earlier
  runs deleted and autovacuum has not cleared yet. At autovacuum's 20% threshold
  (about 576,000 rows, 18 days of deletions) that is up to about 1,450 leaf
  pages, plus the previous run's ~530 heap pages the first time. Measured with
  600,000 such entries, none yet marked dead: 11,054 pages on the first walk,
  1,645 on the next. At 30 ms a cold page (see
  [postgres-query-costs.md](../operations/postgres-query-costs.md)) a whole run is about
  3,100 cold pages (about 2,000 for the first walk, about 17 per batch after
  it), about 93 s.
- **Not worth tuning autovacuum for.** A lower
  `autovacuum_vacuum_scale_factor` on this table would clear those entries
  sooner, but every vacuum of a 2.9M-row table reads its two B-tree indexes in
  full, about 50,000 pages. Vacuuming every 2 days instead of every 18 costs
  about 25,000 cold page reads a day to save at most about 1,450 on the walk.
  Where cold reads are the cost, that is a poor trade.
- **Bounds:** 400 batches (200,000 rows) or 240 s a run, then the rest waits a
  day. The lease is 600 s and the heartbeat 60 s. Nothing a client sees depends
  on when the run happens: a cursor answers 410 only once the watermark has
  passed it, and the watermark only moves together with the rows it covers. A
  late or failed run only keeps rows longer.

No row is 90 days old before 2027-02-08, 90 days after the feed went live, so
until then each run reads a few rows and stops.

No application SQL function is called directly; the trigger functions these
writes fire (the `sync_seq` stamps, the location triggers) run as the caller,
and their sequences are owned by the tables the role may INSERT into, so the
migrator's sequence grant covers them. PostGIS functions keep their default
`EXECUTE` for `PUBLIC`.

Both lists are proven by `services/__tests__/job-queue-roles-routine.test.ts`,
which runs every routine family end to end as the restricted roles with the
providers' HTTP replaced by fixtures, and fails on a failed run or on any
`permission denied` (or SQLSTATE `42501`) a runner swallowed and logged. The
backend test schema has no PostGIS and no Kilter catalog tables, so CI proves
the routine cycle, the Aurora shared catalog and the self-heal; the full proof
(gym locations, MoonBoard, the Kilter catalog) runs against a migrated database
named by `ROUTINE_GRANTS_DATABASE_URL`, such as the dev DB image with its
pending migrations applied. Run it before changing either list.

## Queues

| Queue | Policy | Consumer |
| --- | --- | --- |
| `background-interactive-import` | `stately` | `interactive-import` worker |
| `background-routine-provider` | `stately` | `routine-provider` worker |
| `background-maintenance-delivery` | `stately` | `maintenance-delivery` worker |
| `background-batch` | `stately` | `batch` worker |
| `background-schedule` | `standard` | backend (schedule fan-out) |
| `background-job-reconcile` | `singleton` | backend (reconciliation) |

The per-role queues replace the `background-probe-<role>` queues, which were
`standard` and are no longer created or consumed. A probe still queued in one
at deploy time is never run; probes are disposable, so re-send it with
`operator.ts probe`. The old queues stay in the `pgboss` schema, unused. Probes
now ride the family queue like any other family. pg-boss cannot change a queue's policy after
`createQueue`, so a policy change always means a new queue name.

**Always pass a singleton key.** `stately` admits one queued plus one active job
per `singletonKey`, and a job without one shares the empty key with every other
keyless job on that queue: the second enqueue is silently dropped.
`enqueueBackgroundJobOn` therefore always sends one: the caller's
`singletonKey` override if given, else the family's `singletonKey(payload)`,
else the run ID (no dedup). pg-boss sees it as `<family>:<key>`, so two families
on one queue never dedupe against each other; the ledger stores the unprefixed
key in `background_job_runs.singleton_key`. A stately queue also has one `retry`
slot per key: when two runs share a key and both fail, the second one's retry
insert collides and it lands in `failed` with `retry_count < retry_limit`, so a
keyed family must coalesce its work before enqueue rather than rely on retries.

## Job families

A family module lives in `packages/backend/src/workers/families/<name>.ts`,
is listed in `BACKGROUND_JOB_FAMILIES` (`packages/db/src/background-jobs.ts`)
and registered in `families/index.ts`. The build fails if a listed name has no
module. The module declares:

- `name` and `roles`: the worker roles allowed to run it (most have one).
- `options`: `expireInSeconds` (one attempt's lease, at most 24 h),
  `retryLimit`, `retryDelay`, `retryBackoff`, `retryDelayMax`,
  `heartbeatSeconds` (at least 10), and `deadlineSeconds`, the absolute
  deadline for the whole run across retries (`deadline_at`). All of them go on
  each job at `send()`; the queue defaults apply to nothing we send.
- `payload`: a zod schema. It runs at enqueue and again before `execute`. The
  payload must be a JSON object and must name what to work on, never how to
  authenticate: no credentials, tokens or provider URLs.
- `singletonKey(payload)` (optional): the natural dedup key, such as a
  credential ID.
- `schedules` (optional): `{ key, cron, tz?, role?, fanOut(db) }` entries (see
  below). `role` is required when the family serves more than one role; each
  `fanOut` result may also carry its own `role`.
- `execute(context, payload)`. `context` carries `runId`, `family`, `signal`,
  `transaction(callback)` for every write (the attempt fence) and `database`
  for unfenced reads only. Provider HTTP goes through neither.

| Family | Roles | Lease | Retries | Deadline | Key |
| --- | --- | --- | --- | --- | --- |
| `worker-probe` | all four | 120 s | 3, 15 s backoff to 120 s | 24 h | run ID |
| `refresh-recommendations` | `batch` | 1,200 s | 2, 300 s backoff to 900 s | 20 h | `nightly` |
| `refresh-hold-features` | `batch` | 1,200 s | 2, 300 s backoff to 900 s | 20 h | board |
| `refresh-climb-grades` | `batch` | 1,800 s | 1, after 900 s | 20 h | `nightly` |
| `refresh-climb-neighbors` | `batch` | 21,600 s | 2, 300 s backoff to 900 s | 22 h | board |
| `refresh-climb-trending` | `batch` | 3,600 s | 2, 300 s backoff to 900 s | 20 h | `nightly` |
| `export-board-snapshots` | `batch` | 21,600 s (heartbeat 120 s) | 1, after 300 s | 20 h (live scan: skips itself after 840 s) | mode (`nightly`, `live-scan`) |
| `refresh-moonboard-angle-estimates` | `batch` | 1,800 s | 1, after 900 s | 6 days | `weekly` |
| `refresh-moonboard-wide-angle-estimates` | `batch` | 7,200 s | 1, after 900 s | 6 days | `weekly` |
| `spray-wall-health` | `batch` | 600 s | 1, after 300 s | 6 days | `weekly`, or the backfilled `weekStart` |
| `community-monthly-stats` | `batch` | 900 s | 1, after 300 s | 20 h | `months`, `+retireMonths` when set, `:dry-run` on a dry run (`2` daily, `13+1` Mondays) |
| `aurora-user-sync` | `interactive-import` | 1800 s (heartbeat 300 s) | 3, 30 s backoff to 300 s | 2 h | `userId:boardType:linkGeneration` |
| `kilter-user-sync` | `interactive-import` | 1800 s (heartbeat 300 s) | 3, 30 s backoff to 300 s | 2 h | `userId:kilter:linkGeneration` |
| `provider-routine-cycle` | `routine-provider` | 600 s (heartbeat 300 s) | none | 57 060 s (the fan-out budget) | `aurora` / `kilter` |
| `aurora-shared-sync` | `routine-provider` | 3600 s (heartbeat 300 s) | 1, after 300 s | 57 060 s (the fan-out budget) | the board |
| `kilter-catalog-sync` | `routine-provider` | 7200 s (heartbeat 300 s) | 1, after 300 s | 57 060 s (the fan-out budget) | `kilter` |
| `quantum-catalog-sync` | `routine-provider` | 600 s (heartbeat 300 s) | 1, after 60 s | 57 060 s (the fan-out budget) | `quantum` |
| `moonboard-locations-sync` | `routine-provider` | 1800 s (heartbeat 120 s) | 1, after 600 s | 24 h | `moonboard` |
| `climb-stats-self-heal` | `maintenance-delivery` | 900 s (heartbeat 120 s) | 1, after 300 s | 1 h | `climb-stats` |
| `integration-export` | `maintenance-delivery` | 120 s (heartbeat 30 s) | 3, 30 s backoff to 300 s; safe 429 follow-ups capped separately | 1 h | export ID |
| `strava-revocation` | `maintenance-delivery` | 120 s (heartbeat 30 s) | 5, 30 s backoff to 300 s | 30 min | credential ID + connection generation |
| `user-data-export` | `maintenance-delivery` | 300 s (heartbeat 30 s) | 1, after 15 s | 30 min | `userId:boardType:ISO-week` |
| `spray-wall-art` | `maintenance-delivery` | 300 s (heartbeat 30 s) | 2, 30 s backoff to 300 s | 1 h | `art:versionId:recipe` |
| `reclaim-logbook-snapshots` | `maintenance-delivery` | 300 s (heartbeat 60 s) | 1, after 60 s | 15 min | `logbook-snapshots` |
| `prune-logbook-changes` | `maintenance-delivery` | 600 s (heartbeat 60 s) | 1, after 300 s | 1 h | `logbook-changes` |

Throw `BackgroundJobError(code)` from `execute` to record a bounded,
credential-free `error_code` (`/^[A-Z][A-Z0-9_]{0,63}$/`); pass
`{ retryable: false }` to end the run now instead of spending retries. Any other
error records `ATTEMPT_FAILED` and retries. A run whose family the worker's role
does not serve fails with `UNKNOWN_FAMILY`, and a stored payload the schema now
rejects fails with `INVALID_PAYLOAD`; both cancel the pg-boss job (no retry),
and the worker keeps polling. Deploy consumers before producers so a new family
never reaches a worker that cannot run it.

### Enqueueing and dedup

`enqueueBackgroundJobOn(transaction, boss, { family, payload, role?, runId?,
singletonKey? })` validates the payload, inserts the run row and sends
`{ runId }` inside the caller's transaction (`enqueueBackgroundJob` opens one).
`role` is required only for a family with more than one role. When pg-boss
drops the send because a queued job already holds the key, the ledger insert is
rolled back to a savepoint, the existing queued run is found through its key,
`ALREADY_QUEUED` is logged and that run's ID is returned with
`alreadyQueued: true`. The rollback is a savepoint, not a DELETE, because worker
logins deliberately cannot delete ledger rows. If the queued twin was fetched
(or cancelled) between the dropped send and the lookup, the enqueue tries once
more, which normally succeeds because the queued slot is now free; if it is
dropped again with no queued holder, the running holder's run is returned. It
never throws out of the caller's transaction for a dedup.

### Schedules and `BATCH_FAMILIES_DISABLED`

Only the backend registers schedules; the worker's queue client is built with
`schedule: false`. Every family runs by default, so shipping a new family needs
no env change. The exception is a family whose module names a `scheduleSwitch`:
its schedules are registered only while that backend variable is `on` (unset,
`off` or anything else: not registered). Today that is `refresh-climb-trending`
with `CLIMB_TRENDING_SCHEDULE`. Operator runs do not need the switch. On boot the backend reads `BATCH_FAMILIES_DISABLED`, a comma
list of family names to switch off (unset or empty: none; `all`: every family,
which is what `packages/backend/.env.development` sets). An unknown name, or
a running multi-role family whose schedule names no role, removes every family
schedule, registers nothing and logs an error; the backend still boots, and
request paths treat every family as off. `BATCH_FAMILIES_ENABLED` is retired:
the backend ignores it and logs a warning at boot if it is still set. For every
schedule of a running family it calls
`boss.schedule('background-schedule', cron, { family, key }, { key:
'<family>/<key>', tz: tz ?? 'UTC', missed: 'once' })` (pg-boss allows only
letters, digits, `_`, `.`, `-` and `/` in a schedule key, so not `:`), and it
unschedules every
other key on that queue, so disabling a family removes its schedules on the next
boot. With at least one family running it also starts one
`background-schedule` consumer (`localConcurrency: 1`) that runs the schedule's
`fanOut(db)` and enqueues one job per result. `ALREADY_QUEUED` counts as
success. A failed fan-out throws so pg-boss retries the tick. A failed single
enqueue is logged with a bounded code (never payload contents), counted and
skipped, since retrying the tick would duplicate every job that did enqueue
under a run-ID key. When every request in a tick fails, nothing was enqueued, so
the tick throws and pg-boss retries it.

The same list gates producers that are not schedules: a link and "Sync now"
queue `aurora-user-sync` / `kilter-user-sync` runs, an export request
queues a `user-data-export` run, and a spray wall publish (or an owner picking
a generated background) queues a `spray-wall-art` run, only while those
families are not listed in `BATCH_FAMILIES_DISABLED` (see "Provider sync
families").

## Batch families

Seven scheduled data jobs that ran on GitHub Actions (two of them weekly) run
on the batch worker; all seven have cut over (snapshot export, the four nightly
refreshes and the two weekly MoonBoard estimates). The Actions workflows are
manual fallbacks, and `BATCH_FAMILIES_DISABLED` switches a family off. The job
bodies live in `packages/db/src/jobs/` (package export `@boardsesh/db/jobs`)
and take `{ db, signal, transact, log, ...params }`: `db` for reads, `transact`
for every write batch, and they throw instead of exiting. The CLIs in
`packages/db/scripts/` pass `db.transaction`; the families pass the attempt
fence (`context.transaction`). The worker never imports
`scripts/db-connection.ts`, which loads dotenv files and exits on a missing URL.

| Family | Cron (UTC) | Payload | Heartbeat | Writes | Workflow it replaces |
| --- | --- | --- | --- | --- | --- |
| `refresh-recommendations` | `0 6 * * *` | `{}` | 30 s | `board_setter_stats`, `board_climb_send_stats`, the public cohort playlists, the weekly `board_climb_stats_history` catch-up, the `board_benchmark_marks` diff and the new-benchmarks playlists ([new-benchmarks.md](../data/new-benchmarks.md)) | `refresh-recommendations.yml` |
| `refresh-hold-features` | `15 6 * * *` | `{ board = 'kilter', dryRun?, shadow? }` | 30 s | `board_hold_features`, the shadow `user_hold_classifications` | `refresh-hold-features.yml` |
| `refresh-climb-grades` | `30 6 * * *` | `{ refit?, dryRun?, validateOnly? }` | 900 s | `board_grade_coefficients`, `board_climb_grades` | `refresh-climb-grades.yml` |
| `refresh-climb-neighbors` | `45 6 * * *`, one job per board | `{ board, full?, dryRun?, refillGaps? }` | 60 s | `board_climb_neighbors`, `board_climb_neighbor_runs`, `board_climb_neighbor_group_runs` | `refresh-climb-neighbors.yml` |
| `refresh-climb-trending` | `50 6 * * *`, only with `CLIMB_TRENDING_SCHEDULE=on` on the backend | `{}` | 300 s | `board_climb_trending`, `board_climb_ascent_days`, `board_climb_trending_runs` ([trending.md](../data/trending.md)) | none, new with #8254 |
| `export-board-snapshots` | `15 7 * * *` (`nightly`), `7,22,37,52 * * * *` (`live-scan`) | `{ mode, board?, layout?, refreshThreshold?, gzipOnly?, skipPrune? }` | 120 s | nothing in Postgres; SQLite artifacts and manifests to the snapshot bucket | `export-board-snapshots.yml` |
| `refresh-moonboard-angle-estimates` | `0 8 * * 1` | `{ publish = true, validateOnly?, dryRun? }` | 600 s | `board_grade_coefficients`, `board_climb_grades` | `refresh-moonboard-angle-estimates.yml` |
| `refresh-moonboard-wide-angle-estimates` | `30 8 * * 1` | `{ publish = true, dryRun? }` | 300 s | `board_climb_grades` (no coefficients: the angle surface is refit from `board_climb_stats` every run) | `refresh-moonboard-wide-angle-estimates.yml` |
| `spray-wall-health` | `45 8 * * 1` | `{ weekStart?, dryRun? }` | 300 s | nothing in Postgres; one `Spray Wall Health Weekly` PostHog event (`docs/analytics/growth-metrics.md`) | none — new with #6062 |
| `community-monthly-stats` | `30 7 * * 0,2-6` (`daily`, `{ months: 2 }`), `30 7 * * 1` (`weekly`, `{ months: 13, retireMonths: 1 }`) | `{ months = 2 (1 to 13), retireMonths = 0 (0 to 12, only with months 13), dryRun? }` | 300 s | nothing in Postgres; 21 `Community Monthly Summary` / `Community Monthly Rank` PostHog events per month with lighting (`docs/analytics/growth-metrics.md`, "Community monthly recap") | none, new |

Measured on GitHub Actions against production in Sep 2026: recommendations
about 25 s, hold features about 60 s, grades about 4 minutes, of which the
publish transaction was 69 s with 99.7% of rows held by hysteresis. The
neighbours job takes seconds per board on a normal night; full builds of every
board ran on 2026-09-25 in about 9 minutes for Kilter (295k climbs in one
layout) and 13 for MoonBoard (2.3M rows).
The MoonBoard angle-estimate job took about 157 s end to end (publish ~131 s,
216k rows); the MoonBoard wide-angle job about 24 minutes end to end, of which
the publish alone was **~1,429 s for 2.89M rows**. That wide-angle number is
from an insert-only run before the `IS DISTINCT FROM` guard existed, so every
row was a real write. The steady state, where most rows are unchanged, has not
been measured yet. Before enabling either MoonBoard family, measure it twice:
the Sep 28 GitHub Actions run (the first weekly run with the guard), and a
`{"dryRun":true}` run on the batch VM, noting its duration and peak RSS.

**A fenced write batch must finish inside the heartbeat window.** The fence
holds the run row's lock until it commits, and the worker's heartbeat needs
that lock, so no touch lands while a batch runs; the fence then rechecks the
heartbeat before commit. The last touch can already be up to 10 s old when a
batch starts (the worker touches every 10 s at most), so the safe bound on one
fenced batch is `heartbeatSeconds` minus 10 s: about 20 s for a 30 s family.
Longer, and the attempt is lost. Recommendations and hold features write in
short batches (the longest are the setter-stats upsert, about 8 s, and the
weekly MoonBoard history snapshot, about 5 s). The grade publish is one
transaction on purpose (coefficients, gates and every board's grades commit
together), so that family's heartbeat is 900 s. Its honesty report is a plain
read outside the fence. The neighbours job commits each chunk of up to 1,000
lists as one batch: the heaviest measured, on MoonBoard (12 rows a list), took
about 4 s including its compute, and the closing sweep plus watermark 0.6 s.
Its heartbeat is 60 s, a 50 s bound, because the batch VM's round trips to the
Railway primary are longer than a GitHub runner's and not yet measured. Each
group's log line reports its longest write batch (`longest write batch N.Ns`)
and the board's last line its closing batch, so the bound can be checked on
the VM. Its scoring is synchronous and the heartbeat timer only runs between
awaits, so the job also yields to the event loop before every chunk and every
500 climbs of an incremental expansion. Size any new family's heartbeat to its
longest batch, not to its whole run, keep reads out of the fence, and never
run more than a few seconds of synchronous work without an await.

**The MoonBoard angle-estimate job publishes in one transaction**, matching
its CLI's own atomicity contract (coefficients, the estimate upsert and the
stale-row reap commit together or not at all). That transaction is small
(~131 s measured on Actions), so its heartbeat is 600 s: a 590 s bound once the
10 s touch lag is taken off, about 4.5 times the measurement.

**The wide-angle job commits in chunks.** One transaction of 2.89M rows took
~1,429 s on Actions. Under the 1,700 s heartbeat first proposed it fails
whenever the batch VM is more than about 1.18 times slower, rolls back after
writing everything, and holds the run row's lock the whole time, so the
reconciler's `lockRun ... FOR UPDATE` waits behind it. Instead the upserts
commit in keyset chunks of about 50,000 rows by `climb_uuid` (about 3,850
climbs times 13 angles), each chunk one fenced `transact` call. All of a climb's angles land in
the same chunk. The stale-row reap runs after every upsert chunk, in fenced
chunks of its own. The job checks its abort signal between chunks and before
every 500-row statement. At the measured ~0.49 ms per row a chunk takes about
25 s, so the family's heartbeat is 300 s (a 290 s bound, about 11 times one
chunk). Its `expireInSeconds` is 7,200 s: pg-boss ends the lease at
`started_on + expireInSeconds` no matter how often the job is touched, so the
whole run (fit, plan and every chunk, ~24 minutes on Actions) has to fit inside
it.

The trending job (`refresh-climb-trending`) works the same way: its first run
is several hundred short batches with a log line each, and an interrupted one
goes on at the newest day it recorded ([trending.md](../data/trending.md)).

The trade-off, accepted on purpose: while a publish is running, readers can
see this week's surface for some climbs and last week's for others. Each
climb's 13-angle ladder is always from a single run. The upsert skips rows
whose values did not move, so the mix only touches climbs whose integer grade
changed this week. An interrupted run leaves a committed prefix of whole
climbs; the retry re-plans from scratch and the rows already committed are
no-ops. A generation column that would flip the whole surface at once was
rejected: it would rewrite all 2.89M rows every week and re-send about 1.2M
rows to every MoonBoard device.

`refresh-climb-grades` fails a blocking validation gate with
`BackgroundJobError('GATES_FAILED', { retryable: false })`: nothing was
written, and the same data fails the same gate. The payload cannot set
`allowEmptyBacktest`, `publishCrossAngleEstimates` or `contentPriorFile`; those
stay CLI-only, as in the workflow. Every heavy grade read runs with
`max_parallel_workers_per_gather = 0` in its own short transaction (a session
`SET` would reach only one of the worker's two pooled connections).
`refresh-hold-features` runs its reads one at a time for the same pool budget.
Both MoonBoard estimate jobs fail an unusable fit (no usable dual-angle sample,
or zero angle-surface coverage from either shape board) with
`BackgroundJobError('FIT_UNUSABLE', { retryable: false })`, thrown from the
jobs' own `MoonboardFitUnusableError`: nothing was written, and a retry would
only refit the same unusable data.

**Batch container environment**, beyond the common worker variables:

| Variable | Value |
| --- | --- |
| `WORKER_ROLE` | `batch` |
| `NODE_OPTIONS` | `--max-old-space-size=4096` (the grade job holds every board's stats in memory; the neighbours job holds one layout's climbs and hold index, Kilter layout 1 the largest) |
| `POSTHOG_PERSONAL_API_KEY` | PostHog personal key with query access. Unset: the send stats are skipped and the run logs a warning. |
| `POSTHOG_PROJECT_ID` | Optional, default `412845` |
| `POSTHOG_HOST` | Optional, default `https://us.posthog.com` |

The PostHog request runs outside every fence with a 60 s timeout joined to the
job's signal.

`export-board-snapshots` adds the snapshot bucket and a scratch disk:

| Variable or mount | Value |
| --- | --- |
| `SNAPSHOTS_S3_BUCKET_NAME`, `SNAPSHOTS_AWS_ACCESS_KEY_ID`, `SNAPSHOTS_AWS_SECRET_ACCESS_KEY`, `SNAPSHOTS_AWS_ENDPOINT_URL`, `SNAPSHOTS_AWS_REGION` | Permanent worker R2 configuration; see `docs/data/board-snapshots.md`. Legacy `AWS_*` fields remain available for rollback. Actions stays disabled. |
| `SNAPSHOT_PUBLIC_BASE_URL`, `SNAPSHOTS_PUBLIC_BASE_URL` | Both are `https://snapshots.boardsesh.com`. Storage client reads passed; normal producer and native reader acceptance are tracked in `docs/operations/r2-migration-2026-10.md`. |
| `SYNC_STABILITY_WINDOW_SECONDS` | Only when the backend sets it; the export must use the same window. |
| `SNAPSHOT_ARTIFACT_SHAPE` | Unset. The accepted values are `1` and `2`: `1` is the rollback to the older artifact shape, `2` is the default and the same as unset; see `docs/data/board-snapshots.md` ("Rolling back the artifact shape"). Anything else fails the run. |
| `/tmp` | tmpfs, 1 GiB (`/tmp:size=1g` in blackheathdc-ansible; the container's `mem_limit` is 6 GiB). One layout's SQLite files live there during its export. Kilter's largest peaks at about 498 MB while its vacuum holds the unpacked layout, the packed layout and the grades file, roughly half the mount, then about 250 MB. A layout that outgrows the mount fails its vacuum and keeps its previous manifest entry; see `docs/data/board-snapshots.md` ("Scratch space"). Tmpfs pages are charged to the container's memory cgroup, so the memory limit must cover them on top of the 4 GB heap. |

The family is described in full, with its cutover, in `docs/data/board-snapshots.md`
("Batch worker owner").

**Grants.** `batch=<login>` gets SELECT on the catalog and history the jobs scan
(`board_climbs`, `board_climb_stats`, `board_climb_holds`, `board_placements`,
`board_holes`, `board_sets`, `board_product_sizes_layouts_sets`,
`board_climb_embeddings`, `board_climb_aliases`), SELECT on the outcome
columns of `boardsesh_ticks` (`user_id`, `board_type`, `climb_uuid`, `angle`,
`status`, `attempt_count`, `origin`, `difficulty`, `board_id`, `climbed_at`;
never comments or sessions) and on `user_boards (id, gym_id)` for the grade
model's evidence, and the writes
above: `board_setter_stats`, `board_climb_send_stats`, `playlists`,
`playlist_ownership`, `playlist_climbs`, `playlist_grade_summaries` (the generated playlists' grade bands) and `playlist_layout_summaries` (written in the same transaction), `sync_deletions` (INSERT, from the
`playlist_climbs` delete trigger), `board_climb_stats_history`,
`board_shared_syncs` (the weekly snapshot watermark), `board_hold_features`,
`user_hold_classifications`, `board_climb_grades`, `board_grade_coefficients`,
`board_climb_neighbors` (SELECT, INSERT, DELETE), `board_climb_neighbor_runs`,
`board_climb_neighbor_group_runs`, `board_climb_trending`,
`board_climb_ascent_days` and `board_climb_trending_runs`. The neighbours job
reads only `board_climbs` besides its own tables. On `users` it may insert `(id, name, email)` only, for the two
reserved system users, and read `id`, plus `created_at` for the community
recap below; never `name`, `email` or `image`. For `export-board-snapshots` it also reads the catalogue
tables (`board_products`, `board_layouts`, `board_product_sizes`,
`board_placement_roles`, `board_leds`, `board_kits`, `board_difficulty_grades`,
`board_attempts`, and the approved columns of `board_beta_links`, with
`created_by_user_id`, `tick_uuid` and `board_id` only to leave personal links
out), and which beta links an admin took off: `video_identity`, `board_type`,
`climb_uuid` and `reason` of `beta_link_removals`, never whose log a link hung
on or which admin it was. That list is `BOARD_SNAPSHOT_GRANTS` in
`packages/db/src/board-snapshot-grants.ts`. Its deletion replay observer needs
`pg_read_all_stats` as well, which the migrator cannot grant: the admin runs
`GRANT pg_read_all_stats TO boardsesh_worker_batch WITH ADMIN FALSE, INHERIT
TRUE, SET FALSE` once when provisioning the login, and the family refuses to run
(`SNAPSHOT_OBSERVER_UNPRIVILEGED`) without it. The grade publish creates a temporary table, so the
database must keep PostgreSQL's default TEMPORARY privilege for PUBLIC. Both
MoonBoard estimate jobs need no grants beyond this list: they read
`board_climb_stats`, `board_climbs` and `board_climb_grades` (their own
earlier estimates and, for the wide-angle job, the angle job's 25°/40° rows),
and write only `board_climb_grades` and, for the angle job,
`board_grade_coefficients`. All of these are already granted for the grade
job.

`community-monthly-stats` is read-only and adds column grants
(`COMMUNITY_MONTHLY_STATS_GRANTS`) on top of the list above:

| Table | Columns | Why |
| --- | --- | --- |
| `board_climb_events` | `source` | Only Boardsesh's own LED writes count as lighting. |
| `user_boards` | `is_unlisted` | A gym ranks only on its public, listed boards (`ENUMERABLE_GYM_BOARDS`). |
| `gyms` | `id, name, slug, is_public, deleted_at` | The gym ranking: the public name and slug, and the flags that keep private and deleted gyms out. No owner, contact or location. |
| `boardsesh_ticks` | `uuid` | The tick privacy rule finds a tick's audience in `content_privacy` by its uuid. |
| `users` | `created_at` | New accounts per month. Never the account name: a ranked climber is named by their display name only. |
| `user_profiles` | `display_name, anonymous_on_foreign_boards` | A ranked climber's chosen name and their opt-out from being named. |
| `resource_privacy` | `kind, resource_id, audience` | The spray-wall half of the tick privacy rule: whether a wall is public or unlisted. |

The tick privacy rule applies `sprayClimbVisibilityCondition` to every send.
For a signed-out reader (no viewer), as the recap is, that rule leaves out
every branch that compares a row with the viewer, so its SQL names no follow,
grant or membership table and the batch login holds no grant on
`user_follows`, `resource_grants` or `gym_members`.
`spray-visibility-null-viewer.test.ts` pins that the signed-out form returns
the same walls as the full rule. The recap's gym ranking also leaves out spray
walls an admin hid or their owner deleted, reading `spray_walls (board_uuid,
hidden_at, deleted_at)` from the list above.

What a run costs, measured with `EXPLAIN (ANALYZE, BUFFERS)` on the DR standby
on 2026-10-24 for the Monday window (13 months plus one retired):

| Statement | Time | Buffers |
| --- | ---: | --- |
| Climber ranking | 21.8 s | hit 1,265,523, read 32,952 |
| Sending totals | 0.6 s | hit 416, read 23,343 |
| New accounts | 6 ms | hit 153 |
| Lighting (totals and gyms, one scan) | not measured | one pass over `board_climb_events`, the table `communityStats` already scans in about 430 ms |

The climber ranking runs the tick privacy rule once per native send (about
90,000 over the window, five index probes each), which is what the buffer hits
count. The daily run covers two months, about a sixth of that. Both sit well
inside the 900 s lease. If the Monday run ever nears it, rank climbers on raw
send counts first and apply the privacy rule in that order, stopping once the
next raw count is below the tenth visible count: the rule only removes sends,
so nobody further down can reach the top ten.

The family's schedule exists only once the backend has booted with it, and the
backend deploys after `migrate`, so its first scheduled run already has these
grants (see "A new worker image can start before the migrator has run"). An
operator run enqueued before `migrate` finishes fails with `permission denied`
and retries once.

`packages/backend/src/services/__tests__/job-queue-roles.test.ts` runs every
family under exactly these grants, and `job-queue-roles-snapshots.test.ts` runs
the snapshot exporter under a real login with them plus `pg_read_all_stats`; a
job that starts reading or writing a new table fails there until the list grows.

**Operator runs** (on the batch host, with the worker environment and
`WORKER_OPERATOR_ENABLED=true`):

```sh
node --import tsx packages/backend/src/workers/operator.ts enqueue refresh-recommendations
node --import tsx packages/backend/src/workers/operator.ts enqueue refresh-hold-features '{"board":"tension","dryRun":true}'
node --import tsx packages/backend/src/workers/operator.ts enqueue refresh-climb-grades '{"refit":true}'
node --import tsx packages/backend/src/workers/operator.ts enqueue refresh-climb-grades '{"validateOnly":true}'
node --import tsx packages/backend/src/workers/operator.ts enqueue refresh-climb-neighbors '{"board":"kilter","full":true}'
node --import tsx packages/backend/src/workers/operator.ts enqueue refresh-climb-neighbors '{"board":"moonboard","refillGaps":true}'
node --import tsx packages/backend/src/workers/operator.ts enqueue refresh-climb-trending
node --import tsx packages/backend/src/workers/operator.ts enqueue export-board-snapshots '{"mode":"nightly"}'
node --import tsx packages/backend/src/workers/operator.ts enqueue refresh-moonboard-angle-estimates '{"validateOnly":true}'
node --import tsx packages/backend/src/workers/operator.ts enqueue refresh-moonboard-wide-angle-estimates '{"dryRun":true}'
node --import tsx packages/backend/src/workers/operator.ts enqueue community-monthly-stats '{"months":2,"dryRun":true}'
node --import tsx packages/backend/src/workers/operator.ts enqueue community-monthly-stats '{"months":13,"retireMonths":2}'
```

The last line is the community recap's catch-up after the family was off for
more than four weeks: it removes climber names from the months that left the
13-month window while it was off (see `docs/analytics/growth-metrics.md`, "Names age
out").

Each family has one dedup key (per board for hold features and neighbours, per
mode for snapshots, one weekly slot for both MoonBoard jobs, per window and
retirement for the community recap, whose dry runs get a key of their own), so
a manual run
enqueued while the nightly or weekly run is queued returns that queued run with
`ALREADY_QUEUED`; enqueue again once it has started.
The reverse holds too: a manual run still queued when the nightly schedule fires
takes that key's place, and the nightly job returns it with `ALREADY_QUEUED`. A
queued neighbours `dryRun` therefore swallows its board's nightly run (it writes
nothing and moves no watermark), so enqueue dry runs after the 06:45 fan-out has
started. The two snapshot modes also refuse to overlap in `execute`: a live scan
yields while another snapshot run is running, and a nightly retries later.

`refresh-climb-neighbors` fans its schedule out to one job per board
(`CLIMB_NEIGHBOR_BOARDS`, every board but spray), cheapest first by
`orderBoardsByClimbCount`, and the batch worker runs them one at a time in that
order. The fan-out decides the gap scan once per night (`isGapRefillDay`: the
Sunday UTC run scans for lists that lost a row, as the workflow does) and
writes `refillGaps` into every payload, so a retry or a start delayed past
midnight keeps it. A payload without `refillGaps` (a hand-enqueued run) does
not scan; pass `"refillGaps":true` to scan. A run stopped by its
signal (shutdown, the lease, a lost attempt), whether between batches or
inside one (the fence's AbortError), fails `INTERRUPTED` and retries: a full
build resumes from its recorded groups and lists, and an incremental run's
watermark has not moved, so it scores the same work set again. Only the
changed climbs' own lists are deleted before rescoring; lists that name a
changed climb are rewritten in place, so a stopped run never leaves them short.

**Before enabling `refresh-climb-neighbors`** (an acceptance item of #5800).
The worker runs a registered family whether or not its schedule is enabled, so
both are hand-enqueued runs on the batch VM:

1. A Kilter full build (`{"board":"kilter","full":true}`): record the batch
   container's peak RSS against its memory limit. Kilter layout 1 (295k
   climbs) is the largest single group the job holds in memory.
2. A MoonBoard full build (`{"board":"moonboard","full":true}`): record the
   longest `longest write batch` and the closing batch from its log. MoonBoard
   writes the most rows per chunk; the longest batch must stay well inside the
   50 s bound, or the heartbeat goes up before the family is enabled.

**Cutover, one family at a time** (recommendations, then hold features, then
grades, then neighbours, then the two MoonBoard estimate jobs; snapshots last,
with their own no-overlap steps in `docs/data/board-snapshots.md`):

1. Deploy the migrator with `batch=boardsesh_worker_batch` in
   `MIGRATION_WORKER_ROLES`, and the batch worker with the environment above
   and `WORKER_PAUSED=false`.
2. Redeploy the backend; the family starts with it (to hold it back, list it
   in `BATCH_FAMILIES_DISABLED` first and remove it when ready). The
   Actions workflow keeps running too, on the same cron but hours late (GitHub
   started these 06:00 UTC crons at 10:40 to 11:50 in Sep 2026). For
   recommendations and hold features that overlap is safe: both are
   idempotent, so it costs one duplicate run a night. **Grades is the
   exception:** disable its workflow's schedule the same day the family is
   enabled (step 4 for grades lands with this step, not after it). Two
   overlapping grade publishes are single long transactions over the same rows
   and can deadlock, and on a refit night both would persist a coefficient set.
   **Neighbours is the other exception:** both crons are `45 6 * * *`, and
   only GitHub's lateness keeps the two apart, so the cutover PR deletes the
   workflow's `schedule:` the same day the family is enabled (step 4 lands
   with this step). Two runs on one board at once write the same lists: the
   second writer fails on the list's primary key (the family retries, the
   workflow job goes red). The watermark is never corrupted by that, though
   it may move backwards, which only rescores some climbs. A full build
   overlapping an incremental run is worse: the incremental run's closing
   upsert clears the build's resume state, and the build's closing sweep
   deletes lists the incremental run rewrote before the build started, which
   stay empty until those climbs are touched again or the next full build. Do
   not dispatch the workflow for a board while its family job runs, and enable
   the family only after the two measurements above.
   **The two MoonBoard estimate jobs:** cut both over in the same PR and
   disable both workflow schedules that day. On Actions the 30-minute cron
   offset does not keep them apart (GitHub started the Sep 21 runs about 6.7
   hours late), and a workflow run could overlap a worker run of the same job.
   On the worker they cannot overlap each other: the batch worker runs one
   job at a time (`WORKER_CONCURRENCY=1`), so one waits for the other, and the
   two jobs write disjoint rows anyway (the angle job only 25°/40°, the
   wide-angle job every other angle).
3. Wait for three `succeeded` ledger rows for the family, and compare their
   log output (row counts per phase) with the same nights' workflow logs. For
   neighbours, whose workflow schedule is already gone, three `succeeded` rows
   per board plus spot checks of a few lists per board (the similar strip on
   the web climb page, or `board_climb_neighbors` against the live query as an
   admin).
4. In a follow-up PR (for grades and neighbours, the same day as step 2),
   delete that workflow's `schedule:` block and keep `workflow_dispatch` for
   manual runs. Update the pin in `scripts/__tests__/batch-families-cron.test.ts`
   in the same PR (and, for neighbours, `climb-neighbors-workflow.test.ts`).

Rollback: add the family to `BATCH_FAMILIES_DISABLED` and redeploy (the backend
unschedules it on boot), and restore the workflow's `schedule:` if step 4
already landed.

## Provider sync families

`aurora-user-sync` and `kilter-user-sync` sync one climber's linked account:
right after they link it, and when they tap "Sync now". The payload is
`{ userId, boardType, linkGeneration, requestedBy: 'link' | 'manual' | 'routine' }`
(`routine`: the routine cycle handed over a never-synced account); it names the
account, never how to log in. Worker startup fails when a role serves
either family and `AURORA_CREDENTIALS_SECRET` (both) or `KILTER_OAUTH_CLIENT_ID`
(Kilter) is missing.

### The fences

Every write batch goes through `fencedBatchRunner`
(`workers/families/provider-sync-batch.ts`), the one place three fences meet:

1. the attempt fence (`context.transaction`): this attempt still owns the run
   and its pg-boss lease;
2. the link generation (`assertLinkGenerationCurrent`, `FOR SHARE` on the
   `provider_sync_controls` row): the account has not been relinked or unlinked
   since the job was queued;
3. the credential lease (`acquireCredentialSyncLease`, 10 minutes, renewed by
   every batch): no other run is syncing this account.

Lock order, for every writer: ledger run row, then the user tick advisory lock,
then the control row, then credential and tick rows. The link producers and
"Sync now" lock the control row before they touch `aurora_credentials`, so a
relink waits for an in-flight batch instead of deadlocking with it. The daemons
take no lease, but every Aurora page transaction (daemon or job) takes the tick
lock before its first row lock, so a daemon and a job on the same account
serialize instead of deadlocking. Provider HTTP
(Aurora login and `/sync`, Keycloak, PowerSync) always runs between batches.
The Kilter token refresh keeps its own unfenced `FOR UPDATE` transaction on the
credential row, exactly as the daemon runs it. A fenced batch holds the run-row lock, so
no heartbeat lands while it runs, and pg-boss fails an active job at
`heartbeat_on + heartbeatSeconds`. The families' 300 s heartbeat window is
therefore a hard ceiling on one batch. Aurora workers release those locks between
100-row write units (duplicate log IDs stay together), and between individual
circuits. Kilter keeps its 500-op flushes and existing circuits phase. A batch
that needs longer can never succeed. Aurora advances the page's checkpoints only
after every write unit and its stats flush finish. Interrupted pages replay from
their previous checkpoint; already committed rows must remain idempotent. Ascents
apply all page tombstones before live rows, and circuits are deduplicated and sorted
across the complete page before slicing. A circuit's source, ownership arbitration
and playlist replacement remain one transaction; an exceptionally large individual
circuit can still exceed the heartbeat window. The standalone Aurora daemon keeps
its atomic page writes because it has no job heartbeat.

The stats recompute those batches trigger is not part of them: with a
batch runner the appliers write the `(climb, angle)` keys they touched to
`climb_stats_recompute_pending` in the page or flush transaction itself (an
upsert, so the key commits with the ticks), and after the page or flush commits
the keys are recomputed in batches of at most 500 (`DeferredClimbStatsRecompute`:
upsert a pending row per key, inserting one where none exists, which holds its
lock for the whole batch; one seed INSERT, one aggregate UPDATE; delete only the
rows it observed, at no newer `requested_at`), every batch its own fenced
transaction. A page re-marking one of those keys waits on that lock, so its
marker lands after the batch commits and survives. The daemons, which pass no
batch runner, keep the inline recompute; only their hourly self-heal writes the
table, through the same batches. A worker that stops between
a page and its recompute leaves the rows behind, and the hourly
`climb-stats-self-heal` drains every row older than two minutes, oldest first.
That covers what its tick scan cannot see: a key with no stats row yet (a
first-link climber's own climbs), a key whose tick was deleted or downgraded,
and keys past the scan's 5000-row limit.

### One run

1. Under the fences, check the generation and take the lease. Another run's live
   lease ends the attempt with a retryable `CREDENTIAL_BUSY`; a manual request
   first sets `notify_requester` (nothing reads it yet; a later PR notifies).
2. Claim the named credential with `claimCredentialForRun`, inside a fenced
   transaction so a run gone stale cannot stamp the new link's attempt clock: no
   30 s reclaim gap, no backoff, but the daemon's own eligibility filter, so an
   expired credential is `CREDENTIAL_UNAVAILABLE`.
3. Run the provider sync with `skipSharedSync` / `skipCatalogSync`: the
   board-wide half runs on its own schedule (`aurora-shared-sync`,
   `kilter-catalog-sync`), or piggybacked on the daemon until the cutover.
4. Release the lease and clear `pending_run_id`, unless a retry is coming.

| Error code | Retries | Meaning |
| --- | --- | --- |
| `STALE_LINK_GENERATION` | no | Relinked or unlinked since queued; nothing was written |
| `CREDENTIAL_BUSY` | yes | Another run holds the lease, or took it over mid-run |
| `CREDENTIAL_UNAVAILABLE` | no | No syncable credential (expired, removed, half-written) |
| `PROVIDER_UNAVAILABLE` | yes | Transient provider failure, already recorded on the credential |
| `CREDENTIAL_EXPIRED` / `PROVIDER_SYNC_FAILED` | no | Permanent failure, recorded on the credential and shown on the card |

A credential failure goes through the same bookkeeping as the daemon
(`consecutive_failures`, `last_sync_error`, status rules). A fence refusal or an
abort is never recorded against the account.

A provider 429 with `Retry-After` is not an error code: the attempts pg-boss
would retry with (seconds to minutes apart) would all land inside a window
the provider often sets at an hour. The run instead queues a follow-up of the
same family and payload with `startAfter` set to the delay (at most 6 h; the
follow-up's deadline counts from then), records it as `pending_run_id` and
sets the credential's `provider_retry_after_until` (so the routine claim waits
too; the 429's failure step is taken back) in the lease holder's fenced
transaction, logs `PROVIDER_THROTTLED` and succeeds. The
singleton key is unchanged, so a run already queued for the account absorbs
the follow-up instead.

### Producers, "Sync now" and coalescing

`saveAuroraCredential`, `saveKilterCredential` and the Kilter password path call
`rotateLinkGeneration` inside their transaction, before the credential write,
then `requestProviderSyncOn`, which enqueues the family run and sets
`pending_run_id` unless the family is in `BATCH_FAMILIES_DISABLED` (and does
nothing otherwise). The run commits with the link: a throw after the enqueue rolls back
both. `deleteAuroraCredential` rotates with `linked = false`; the control row
outlives the credential so a job queued before the unlink still fails its check.
For Kilter it reads the refresh token in that transaction and revokes it at
Keycloak only after the commit, so no row lock is held across the HTTP call.

The GraphQL mutation `requestProviderSync(boardType)` is "Sync now": 5 a minute
per user, then one transaction that locks the control row, refuses an unlinked
or expired account (`PROVIDER_NOT_LINKED`), joins the pending run while it is
queued, running or retrying (`coalesced: true`), and otherwise queues a manual
run (`PROVIDER_SYNC_UNAVAILABLE` while the family is off). The queue is
`stately` with one retry slot per key, so coalescing has to happen here, before
an enqueue, never by leaning on pg-boss to hold two queued runs for one account.
The singleton key carries the generation, so a relink gets its own run instead
of being deduplicated onto the old generation's run, which could only fail.
`AuroraCredentialStatus.pendingRunId` (GraphQL and the REST credential list) is
what the app shows as "Syncing"; the REST list's `syncAvailable` says whether the
board's family is enabled, so the app hides "Sync now" until it is.

### Cutover

1. Run the migrator (0244, 0245 and the new grants, with `<worker-role>=<login>`
   entries).
2. Unpause the `interactive-import` worker (`WORKER_PAUSED=false`) with
   `AURORA_CREDENTIALS_SECRET` and `KILTER_OAUTH_CLIENT_ID` (plus
   `KILTER_OAUTH_CLIENT_SECRET` for a confidential client). With no family
   running nothing is queued, so it idles.
3. Deploy the backend. Until the worker is up, list `aurora-user-sync` and
   `kilter-user-sync` in `BATCH_FAMILIES_DISABLED`; remove them to start the
   families. Links now queue runs and "Sync now" works. In the other order, every link
   made before the worker is up queues a run nobody consumes, and its card reads
   "Syncing" until the run's 2 h deadline.

The daemons keep running and keep owning routine syncs until the routine
cutover below. Their claim skips an account a run holds a live lease on
(`excludeLeased`), so a daemon never starts syncing an account a worker is
syncing; a daemon sync already in flight when a link lands costs at most one
duplicate, idempotent sync. Rollback, in reverse: add the
families to `BATCH_FAMILIES_DISABLED` first, then pause the worker once its
queue is empty; runs left queued expire at their deadline and the reconciler
clears the control rows.

## Routine provider sync

Six families cover the Aurora and Kilter daemon work, MoonBoard's locations,
the Quantum catalog and the stats self-heal. All run on the
`routine-provider` worker except the self-heal, which runs on
`maintenance-delivery`. Worker startup refuses a role that serves
`provider-routine-cycle`, `aurora-shared-sync` or `kilter-catalog-sync` without
`AURORA_CREDENTIALS_SECRET` (and `KILTER_OAUTH_CLIENT_ID` for the two that touch
Kilter); MoonBoard's credentials are optional.

| Family | Cron (UTC) | Fan-out | What one run does |
| --- | --- | --- | --- |
| `provider-routine-cycle` | `*/5 * * * *` | `{ provider: 'aurora' }`, `{ provider: 'kilter' }` | Syncs the next due credentials of one provider |
| `aurora-shared-sync` | `7 * * * *` | one per Aurora board but Kilter, least recently synced first | Shared `/sync`, history snapshot, gym locations, one wall-crawl slice |
| `kilter-catalog-sync` | `23 */6 * * *` | one | Kilter catalog, weekly stats repair, weekly history snapshot |
| `quantum-catalog-sync` | `43 */6 * * *` | one | Bootstraps and applies scoped catalogue deltas directly from eWalls |
| `moonboard-locations-sync` | `41 3 * * *` | one | MoonBoard gyms and boards |
| `climb-stats-self-heal` | `13 * * * *` | one | Re-derives stats rows a dropped or deferred recompute left behind |

### The routine cycle

Each run claims and syncs credentials one at a time until one of these stops
it, then succeeds and logs `[worker] routine cycle finished` with the reason:

| Stop | When |
| --- | --- |
| `MAX_CREDENTIALS` | `ROUTINE_CYCLE_MAX_CREDENTIALS` credentials attempted (default 4, 1 to 50): synced, failed or handed to the interactive family; a skipped credential (busy, relinked, out of lease) does not count |
| `BUDGET` | `ROUTINE_CYCLE_BUDGET_MS` passed (default and maximum 120 000), checked before each claim; a started credential finishes |
| `NO_CREDENTIALS` | nothing is due |
| `PROVIDER_THROTTLED` | the provider answered 429 with `Retry-After`: that credential's `provider_retry_after_until` is set to `now() + delay` (capped at 6 h) and the failure step the 429 was charged is taken back. The claim waits for the later of that time and the failure backoff (`last_sync_attempt_at + backoff(n)`), never their sum, and the cycle ends |
| `CYCLE_DEADLINE` | a credential's sync was still running one minute before the lease ends: it is stopped, a transient `CYCLE_DEADLINE` failure is recorded on it under the still-live fence (so `consecutive_failures` backoff parks it and `last_sync_error` shows it), and the cycle ends |
| `CYCLE_DEADLINE_NEAR` | under a minute of the lease was left before the next claim (nothing is claimed, so no attempt clock moves), or before a claimed credential started (it is skipped, its lease handed back, nothing recorded on it) |
| `CYCLE_LATE` | the cycle started with under a minute of its lease left: nothing loaded or claimed, zero tallies |
| `ABORTED` | shutdown or a lost attempt; the run records the abort |

Both limits are validated at worker startup. Why these numbers: 4 credentials
every 5 minutes is 48 an hour per provider, about ten times the daemon's one
every 1 to 15 minutes, on the worker's fixed 2 + 1 connections. The 3-minute
budget leaves the rest of the 600 s lease for the credential in flight: an
incremental Aurora sync is a login and one or two pages, a Kilter one a token
refresh and one PowerSync snapshot. The 300 s heartbeat window bounds one
fenced batch (a page, a 500-op flush, a 500-key recompute), not a credential;
a credential gets its own deadline, one minute before the lease ends.

An account that has never synced (`last_sync_at IS NULL`) is not synced in the
cycle: a full first import can outlast a 600 s lease. The cycle hands it to its
interactive family (`aurora-user-sync` / `kilter-user-sync`, 30-minute lease)
with `requestedBy: 'routine'`, enqueued inside the fenced transaction, and
records the run as `pending_run_id`. If a link or "Sync now" run is already
pending it joins that run instead of queueing another. This needs the
`interactive-import` worker to be running, which the provider sync cutover
(above) already requires.

### Queue share

The `routine-provider` worker runs one job at a time, and every family on its
queue has the same pg-boss priority (0), so pg-boss hands them out in the order
they were queued. The arithmetic that keeps the board-wide jobs moving:

- two routine cycles (Aurora and Kilter) are queued every 5 minutes, each
  claiming credentials for at most `ROUTINE_CYCLE_BUDGET_MS` (120 000, also the
  maximum). The budget is soft: the credential running when it passes
  finishes, up to the lease. So each cycle takes 120 s plus that last
  credential's overrun, and 2 x 120 s plus the overruns has to fit the 300 s
  window with room left for `aurora-shared-sync`, `kilter-catalog-sync`,
  `quantum-catalog-sync` and `moonboard-locations-sync`;
- those are singleton-keyed (one queued per board), so a board-wide job
  queued at :07 waits for at most the cycles queued before it, never for the
  cycles queued after it.

Two things break this, so do neither: a board-wide family with a LOWER
priority than the cycle (it would wait behind every cycle ever queued, since
the cycles never run dry), and a larger budget (two cycles plus their last
credentials' overrun would fill the whole 300 s). The worker refuses to start
with `ROUTINE_CYCLE_BUDGET_MS` above 120 000, and the error states this
arithmetic; lower is safer.

The run's absolute deadline is the full-fan-out budget
(`BOARD_WIDE_FAN_OUT_DEADLINE_SECONDS`, 15 hours 51 minutes today), not the
lease's 10 minutes: the routine worker runs one job at
a time, and a cycle queued just after :07 waits behind the whole hourly
`aurora-shared-sync` fan-out, one run for every board in `AURORA_BOARDS` except
Kilter, the `kilter-catalog-sync` at :23 and the `quantum-catalog-sync` at :43,
with their own leases and retries at the same priority. With a shorter deadline such a cycle would
already be past it when fetched and fail at claim, and the later ticks would
coalesce onto that doomed run. A cycle that waited that long simply runs late;
the next one is queued behind it (one queued plus one active per provider). A
cycle that starts with under a minute of its lease left ends at once, before it
loads the adapter or claims anything, with the usual `routine cycle finished`
summary: `stop: CYCLE_LATE` and zero tallies.

The claim is the daemon's `claimNextCredentialForSync` (attempt-clock fairness,
failure backoff, the 30 s reclaim gap) with `excludeLeased`, run inside the
attempt fence so a run gone stale cannot stamp an attempt clock. Each claimed
credential then goes through `runRoutineCredentialSync`
(`workers/families/provider-sync-batch.ts`), the same adapter and fences as a
first-link sync: read the link generation (creating the control row of a
credential linked before rows existed), take the lease, sync with every write
behind `fencedBatchRunner`, release the lease. The claim's row is only a
snapshot, so the transaction that takes the lease also re-reads the credential
`FOR SHARE` (after the control row, the fenced-batch lock order) and syncs that
row; if it was rewritten since the claim (a relink rotates the generation the
fence was just read from and replaces the secrets), the lease goes straight
back and the credential is a logged `CREDENTIAL_RELINKED` skip, left to the
relink's own interactive run. A never-synced account is
instead handed to its interactive family in one fenced transaction that takes
the lease, queues (or joins) the interactive run, records it as pending and
hands the lease back, so no committed lease sits between the check and the
enqueue. `excludeLeased` is a required option: every claimer passes it. A lease another run holds, a
relink or unlink mid-sync, or a lease lost mid-sync is a logged skip. A
credential's own failure (bad password, provider down, a database error while
applying) is recorded on the credential through the daemons' bookkeeping. None
of these fails the run; only a database or queue error outside that
bookkeeping, an abort or a lost attempt does. The run never retries: the next
one is 5 minutes away.

### The board-wide families

`aurora-shared-sync` fans out one run for every board in `AURORA_BOARDS`
except Kilter at :07, least recently synced board first (by its
`board_shared_syncs` cooldown stamp; never-run boards lead). The routine worker
runs one job at a time, so the last board can wait behind every other board's
run and both catalogs. Aurora has a one-hour lease, Kilter a two-hour
lease and Quantum a ten-minute lease; each may retry once. The deadline
(`BOARD_WIDE_FAN_OUT_DEADLINE_SECONDS`, in `workers/families/fan-out-budget.ts`)
is derived from the families' own options: boards x worst(shared) +
worst(kilter) + worst(quantum) + an hour of slack for the routine cycles,
where worst = lease x (1 + retryLimit) + retryDelay x retryLimit.
Five boards give 5 x 7500 + 14 700 + 1260 + 3600 = 57 060 s. A
late board runs late instead of expiring at claim, and a test fails if the
options ever outgrow the budget. Both catalogs and the routine cycle can wait
behind the same runs, so they carry the same deadline.

The homelab Loki rules in the `boardsesh-catalogs` group
watch both six-hour jobs in the routine worker logs. A committed terminal
`[worker] catalog sync failed` warns in Discord. The event includes the family,
run ID and bounded ledger code. Pending retries and lost attempts do not emit it.
Only `[worker] catalog sync finished` records a full refresh, after all Quantum
models or the Kilter catalog and maintenance phases return. Skips, throttling
and individual scope or phase logs cannot clear a failure. Ingestion can
finish before queue settlement, so use `background_job_runs` for queue status.

After 14 hours without a finish and two minutes of sustained silence, Loki
alerts Discord and ntfy for that board. Check Alloy delivery, worker logs and
the schedule. On the read-only replica,
verify each Quantum model's `board_shared_syncs` checkpoint. Kilter's
`__local_catalog_sync__` records cooldowns even on failure. Verify its catalog
phase completion and imported climbs before concluding that it recovered.

`quantum-catalog-sync` owns the Quantum refresh schedule; there is no separate
Quantum daemon. The acquisition package reads the direct eWalls API through an
explicitly configured shared-catalogue identity. Bounded bootstrap pagination
must complete before publication; later reads use an opaque per-model server
checkpoint. Acquisition runs outside transactions; import
batches and the `board_shared_syncs.metadata` checkpoint use the job's attempt
fence. Bundled hardware geometry must match before a catalog can be accepted.
Personal account collections and outbound uploads are separate from this shared
catalogue job. Credential configuration, scope rebinding, and remaining partner
validation are described in [quantumboard.md](../boards/quantumboard.md).

`aurora-shared-sync` and `kilter-catalog-sync` borrow a token from the board's
most recently successful `active` credential (Kilter falls back to the
`KILTER_TEST_USERNAME`/`KILTER_TEST_PASSWORD` account) and never record
anything against it. They claim the daemons' `board_shared_syncs` cooldown slot
with 50 minutes, measured from the claim: the slot is re-stamped when a run
ends, backdated by the run's length, so however long a run takes the next
hourly tick finds it free (and a second writer inside the hour is still turned
away). A held slot succeeds as a logged
`SHARED_SYNC_COOLDOWN` / `CATALOG_SYNC_COOLDOWN`, no credential to borrow as
`SHARED_SYNC_NO_DONOR` / `CATALOG_SYNC_NO_DONOR`; neither does any work. A
transient provider failure is a retryable `PROVIDER_UNAVAILABLE` and re-stamps
a five-minute cooldown so the retry can claim; a permanent one is
`SHARED_SYNC_FAILED` / `CATALOG_SYNC_FAILED` with no retry. A 429 with
`Retry-After` closes the slot and holds the borrowed donor (bound to the link it
was borrowed under) for that long, and the run succeeds as a logged
`PROVIDER_THROTTLED`. A Kilter donor relinked mid-run is a retryable
`DONOR_RELINKED`: its token belongs to the new link. A step the runner
swallows on purpose (a wall crawl, the weekly stats repair) logs its error class
and SQLSTATE, never its message, but a lost attempt fence or an abort is
always rethrown. Both jobs write only through the attempt fence, the slot
claim and stamp included, so a run that outlived its lease stops at its next
batch instead of writing beside its replacement. The Aurora shared sync uses
one transaction per Aurora page, per 25 gyms, and for the snapshot, heal and
notifications. The Kilter catalog uses one per layout flush, per 5000 stats
rows, and for the backlog, layout aliases, each 25-gym location batch, the
wall sources, notifications, the deletion apply, the weekly repair's apply
(one atomic transaction, the largest batch on a big catalog) and its
watermark, and the history snapshot. Provider HTTP runs between batches and
takes the run signal, the Kilter reference stream included. Details:
[aurora-sync.md](../data/aurora-sync.md#worker-families),
[kilter-sync.md](../data/kilter-sync.md#cooldown--piggyback).

`moonboard-locations-sync` logs in with `MOONBOARD_USERNAME` /
`MOONBOARD_PASSWORD`. Without them the run succeeds as a logged
`MOONBOARD_CREDENTIALS_ABSENT` and writes nothing, not even a freshness marker
([moonboard-sync.md](../data/moonboard-sync.md#scheduled-sync)).

`climb-stats-self-heal` first drains `climb_stats_recompute_pending` (rows
older than two minutes, oldest first, `FOR UPDATE SKIP LOCKED`, up to
`SELF_HEAL_MAX_DRAIN_BATCHES` batches of 500, default 20, 1 to 200; a drain
that stops at the cap logs `SELF_HEAL_DRAIN_CAPPED` with the pending rows
left, the sign of a backlog the hourly pass is not keeping up with), then scans flash and send ticks from the last 3 hours that are
newer than their stats row (at most 5000 keys) and recomputes them in fenced
batches of 500.

### Routine cutover

Exactly one owner at every step; never run the daemons and the families
together.

0. Prove the grants on a fully migrated database first: a private,
   throwaway copy of the dev DB image, never a shared or remote database (and
   never `vp run db:migrate`, which follows your `.env` wherever it points).
   The full proof runs every routine family, gym locations and the Kilter
   catalog included, as the restricted roles; CI runs only the test-schema
   half.

   ```bash
   docker run -d --rm --name routine-grants-db -p 5440:5432 --shm-size=256m \
     -e POSTGRES_PASSWORD=password -e POSTGRES_DB=main \
     ghcr.io/boardsesh/boardsesh-dev-db@sha256:<the digest in docker-compose.yml>
   (cd packages/db && DATABASE_URL=postgresql://postgres:password@localhost:5440/main \
     vp exec tsx scripts/migrate.ts)
   ROUTINE_GRANTS_DATABASE_URL=postgresql://postgres:password@localhost:5440/main \
     vp test run --project backend-serial job-queue-roles-routine
   docker rm -f routine-grants-db
   ```

   Both tests in that file must pass; the second is the one that needs the
   URL (it is skipped without it).
1. Run the migrator with the new grants
   (`routine-provider=<login>`, `maintenance-delivery=<login>` entries).
2. Deploy the backend with the new code and the five new families listed in
   `BATCH_FAMILIES_DISABLED`. The workers can take the new image
   now: with the families held off nothing is queued.
3. On the sync host set `SYNC_DAEMON_DISABLED=true`
   (`roles/boardsesh_sync/templates/sync.env.j2`) and restart the daemons: each
   logs one line and exits 0. Because they exit 0, the ansible change must land
   first and set the daemon services' compose restart policy to `on-failure`
   (or stop the units); under `always` or `unless-stopped` Docker restarts a
   clean exit in a loop. Then wait until neither daemon holds its lease. A
   running daemon renews its `sync_daemon_leases` row every 30 s
   (`DAEMON_LEASE_HEARTBEAT_MS`) and another instance may take it over once the
   heartbeat is 90 s old (`DAEMON_LEASE_TTL_MS`); a daemon that shuts down
   cleanly deletes its row, and a disabled one never writes it. The signal:

   ```sql
   SELECT daemon_name, heartbeat_at, now() - heartbeat_at AS age
     FROM sync_daemon_leases
    WHERE daemon_name IN ('aurora-sync', 'kilter-sync');
   ```

   returns no rows, or only rows whose `age` is over 90 s and still growing
   when you run it again a minute later. Until then a daemon may still be
   syncing, and step 4 would run the families beside it.
4. Remove `provider-routine-cycle`, `aurora-shared-sync`, `kilter-catalog-sync`,
   `moonboard-locations-sync` and `climb-stats-self-heal` from
   `BATCH_FAMILIES_DISABLED` and redeploy the backend.
5. Unpause the `routine-provider` worker (`WORKER_PAUSED=false`, with
   `AURORA_CREDENTIALS_SECRET`, `KILTER_OAUTH_CLIENT_ID`, optionally
   `KILTER_OAUTH_CLIENT_SECRET`, `MOONBOARD_USERNAME`, `MOONBOARD_PASSWORD`,
   and `ROUTINE_CYCLE_*` only to change the defaults) and the
   `maintenance-delivery` worker (`SELF_HEAL_MAX_DRAIN_BATCHES` only to work
   off a logged backlog).
6. Watch `/metrics` until each family has three green runs:
   `boardsesh_worker_last_success_seconds{role="routine-provider"}` under 600 s,
   `oldest_pending_seconds` under 7200, `board_shared_syncs` cursors moving
   hourly, and no MoonBoard duplicates in `/admin/gym-duplicates`.

Rollback is the same list backwards: pause the two workers, add the five
families to `BATCH_FAMILIES_DISABLED` and redeploy, wait for their queued runs
to reach a terminal state, then unset `SYNC_DAEMON_DISABLED` and restart the
daemons.

## Attempts, retries and reconciliation

Queue payloads contain only `{ runId }`; the run row carries `family`,
`payload` and `singleton_key`. The run UUID is also the pg-boss job ID and
enqueue idempotency key. A run plus its queue insertion commit in the same
transaction. Leases, retries and the run deadline come from the family (the
probe: 24-hour deadline, 120-second attempt lease, 30-second heartbeat, three
retries with 15-second exponential backoff capped at 120 seconds); queues keep
seven-day retention. Workers touch the job at least three times per heartbeat
window.

Claims lock the run, then its pg-boss row, and check retry count, live lease and
absolute deadline. Each data batch uses `withBackgroundJobAttempt`; it checks
the current attempt token and lease again before commit. Never perform provider
HTTP requests while holding those locks. Personal imports add the tick lock,
the link generation and the credential lease inside each of those transactions
(see "Provider sync families").

Workers explicitly fetch and settle jobs. They do not use automatic `work()`
acknowledgements: a stale callback must not complete/fail a newer attempt by
job ID. Heartbeats and completion/failure execute under the same run/queue
locks, using the Drizzle transaction adapter. Completion and durable success
are atomic; failure and retry/failed state are atomic. Stale handlers do neither.
Signals abort provider work and prevent subsequent guarded batches. SIGTERM
stops polling, aborts active handlers and drains resources within 120 seconds;
Docker allows 130 seconds before termination. The backend supervisor recovers
leases after an ungraceful exit.

Each backend reconciliation invocation examines at most 100 nonterminal runs,
advancing a cursor past healthy work. It rereads state under both locks before
changing anything. Missing jobs, exhausted retries, cancellation and deadline
expiry become explicit outcomes; stale attempts lose their token. The supervisor
owns actual requeueing. Up to 100 terminal ledger rows older than 30 days are
removed per invocation. Active/retryable records are never purged. A third step
clears up to 100 `provider_sync_controls` rows whose `pending_run_id` or
`active_run_id` points at a finished or purged run, so a worker that died
mid-sync never leaves "Sync now" coalescing onto a dead run.

Before clearing those pointers, reconciliation exposes an exhausted or expired
interactive provider import through the existing credential sync error. It checks
the run's account, board and link generation under the control-row lock, preserves
a live replacement run, later successful sync, existing error or expired login,
and keeps the account retryable. A missing ledger row cannot establish ownership
and only clears the stale pointer. This does not backfill failures whose pointers
were already cleared; those accounts need another Sync now after deployment.

## Operator commands and health

Operator commands run on a trusted host, authenticated by OS access and a
restricted database login; there is no public enqueue API. Set
`WORKER_OPERATOR_ENABLED=true` explicitly. With the same worker environment:

```sh
node --import tsx packages/backend/src/workers/operator.ts enqueue <family> ['<json-payload>'] [--id <request-uuid>]
node --import tsx packages/backend/src/workers/operator.ts status <run-uuid>
node --import tsx packages/backend/src/workers/operator.ts replay <failed-run-uuid> [--id <request-uuid>]
node --import tsx packages/backend/src/workers/operator.ts probe [<request-uuid>]
```

`enqueue` accepts only a family that `WORKER_ROLE` serves, and only a payload
that family's schema accepts (default `{}`). Reuse the request UUID after a lost
acknowledgement. Replay accepts only a failed/cancelled run in the configured
role and enqueues a new run with the same family and payload, revalidated
against today's schema; it keeps an explicit singleton key and lets a run-ID key
default again. It never blindly replays external provider side effects beyond
what the family itself does. Omitting `--id` generates a UUID and prints it.
`probe` is the old `enqueue`. No command accepts a queue name or SQL.

Private `/health` reports readiness, role and pause state; stale database contact
returns 503. `/metrics` exports role-labelled readiness, pause, active/pending
counts, oldest pending age, last successful run, process-local completed/failure
counts, RSS/peak RSS and process start time. Counters reset with the process;
backlog and last-success timestamps come from durable records. No credentials,
provider responses or payloads enter logs or metrics. Alert on backlog age and
freshness as well as failures; independent monitors must detect primary outages.

### A worker that loses its job queue (#6683)

Docker only restarts a container whose process exits. An unhealthy container
keeps running, so a 503 on `/health` changes nothing by itself. In October 2026
two workers sat unhealthy for three days. Each had one job-queue query that
never got an answer, and that query held the worker's only pg-boss connection.
Two guards now cover this:

- **Deadlines on the worker's pg-boss pool.** The server cancels and rolls back
  any statement still running after 25 s (`WORKER_JOB_QUEUE_STATEMENT_TIMEOUT_MS`).
  The client drops a query with no answer after 30 s, along with its socket
  (`WORKER_JOB_QUEUE_QUERY_TIMEOUT_MS`). Either way the worker logs one
  `[worker] poll failed`, and the next poll opens a fresh connection. See
  [`docs/operations/db-connectivity.md`](../operations/db-connectivity.md), "Worker job-queue read
  deadline", for why the server's deadline is the shorter one, what a lost fetch
  costs, and why the backend's pool has neither.
- **A stall watchdog** (`packages/backend/src/workers/stall-watchdog.ts`). It
  exits the process with code 1 in either of two cases:
  - **No round trip has succeeded for 10 minutes.** Every 30 s, on its own timer,
    it runs one round trip on the pg-boss pool. It then logs
    `[worker] job queue unreachable, exiting so Docker restarts the worker`. A
    long job does not count as silence, because a running job never uses that
    pool: each run's I/O goes through the Drizzle adapter, on the application
    pool.
  - **The poll loop is still inside one job 10 minutes after that job's lease
    (`startedOn + expireInSeconds`) ended.** It then logs
    `[worker] job still running past its lease, exiting so Docker restarts the
    worker`. This is the same wedge on the application pool: a query or call
    inside the job that never returns. By then the attempt is already lost.
    pg-boss expires it, and the attempt fence refuses its writes, so exiting
    loses nothing.

  The watchdog keeps time on a monotonic clock, so a wall-clock step changes
  nothing. A check that arrives more than a minute late means the process was
  suspended or blocked. Silence then starts counting again from that check.

Restart cadence during a real outage comes from Docker's restart manager. The
delay starts at 100 ms and doubles on each restart up to 1 minute. It drops back
to 100 ms whenever the last run lasted 10 s or more. A worker that exits after
10 minutes therefore restarts at once. If the database is still down, startup
fails, and the loop is paced either by Docker's doubling (a quick failure) or by
the 30 s connect timeout (a hung connect). It never spins.

## Deployment and evidence gates

The `Background Worker Image` workflow builds the dependency-scoped
`Dockerfile.worker`, publishes a commit-tagged image and provenance, and
dispatches the digest to the homelab. See
[`docs/operations/homelab-deploys.md`](../operations/homelab-deploys.md) for the trigger, the trust
model and the kill switch, and
[blackheathdc-ansible #419](https://github.com/marcodejongh/blackheathdc-ansible/pull/419)
for the original digest-pinned deploy design. The dispatch only updates the
pinned digest in the ansible inventory and re-applies the play; it does not by
itself turn a deploy on. The ansible inventory keeps deploy disabled and
workers paused until the owner enables them there. Existing daemon and
detector definitions are untouched.

Deploy schema/queues first, compatible consumers second, producers last. Run
probes and fail/retry/drain drills before enabling a real family. Pause and drain
the old owner before enabling its replacement; rollback restores exactly one
owner. Preserve durable pending data and retain schema during image rollback.

Provisioning, trusted production TLS, actual peak memory/primary load and
interactive-plus-routine capacity tests remain deployment gates. The under-30s
eligible import start target can be measured once the interactive-import worker
is unpaused with the provider families enabled. Probe tests are not evidence of provider import throughput.
Do not close #5614's deployment/capacity acceptance items from code tests alone.

## Dedicated CNC roles

CNC uses a separate homelab VM and two roles: `cnc-interactive` runs the
`cnc-computation` family, and `cnc-generation` runs addressed preview/full pack
jobs. Each retains the standard one-job, two-application/one-queue connection
budget. They need six connections in total and consume none of the existing
background worker queues. The interactive login can select/update only CNC
computations; generation can select/update orders and select artwork assets,
in addition to the standard queue/ledger grants.

The private composite image contains the reviewed Python generator and the
application worker. A local version handshake refuses a mismatched generator
before jobs are fetched. No homelab API or tunnel is exposed publicly. Health
and metrics ports are LAN-only. Private storage and fingerprint credentials are
not placed in queue payloads; emails and analytics remain on the backend.

CNC roles stop fetching on shutdown, allow current jobs 600 seconds to finish,
then abort their child process and bounded storage operations. Their hard process
budget is 645 seconds; container/daemon allowance is at least 660 seconds and
systemd at least 720. Other roles retain their existing shutdown behavior.
See [CNC build packs](../product/cnc-packs.md) for producer, result, rollout and rollback
contracts. Deploy schema/queues/grants before consumers and producers.
