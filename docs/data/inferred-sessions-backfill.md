# Inferred-session backfill

PR #5194 supplies a manual backfill; nothing schedules it. Preparing or deploying
the script does not authorize running `--apply` against production.

## Behaviour

- No flags: inventory eligible users and reconciliation windows. This does not
  predict the number of sessions. A window includes complete UTC days plus runs
  connected across midnight, and can produce several sessions. These are read
  windows only: automatic groups always split at gaps over eight hours. Exactly
  eight hours stays connected; existing explicit assignments remain fixed.
- `--simulate`: use the live planner in a read-only, repeatable-read transaction
  per window. Reports new sessions, runs assigned to explicit sessions, merges,
  emptied sessions, and new-session size/duration. Explicit-assignment totals
  include ticks already assigned there; they are not counts of newly moved ticks.
- `--apply`: use the same planner in a serializable transaction per window. Each
  window takes the climber's tick lock first, so live saves and imports for that
  climber wait for it, and a window that waited behind one is retried (up to three
  attempts) when its snapshot turns out stale (40001 or an anchor race). Counts
  newly inserted sessions only after commit. The flag enables inference only in
  this process; it does not change the backend service's feature flag.
- By default the backfill refuses every window requiring a merge or emptied-session
  removal. `--allow-safe-merges` (with `--simulate` or `--apply`) lets a window
  through when every session it removes holds no history; see
  [What `--allow-safe-merges` allows](#what---allow-safe-merges-allows). Any
  other removal still refuses its window. All modes that plan also reject moving a tick out of its explicit session or
  processing a clipped window. Ordinary live tick writes instead skip clipped
  inference so climbers can still log their tick. Failures roll back that window, log the user ID,
  continue with later users, and produce exit code 1.
- `--delay-ms` pauses between windows for apply/simulation and between users for
  inventory. `--limit` limits users, not windows. `--user` explicitly processes one
  user's complete history, including already-assigned ticks.
- Fleet selection includes only users with unassigned ticks. It is not a repair
  sweep for users whose ticks are all assigned incorrectly. `--resume-from` is
  inclusive and uses the database's user-ID ordering.

The older production figures in the original PR body were measured before the
eight-hour grouping rule. Re-measure counts and timing; they are not rollout gates.

## What `--allow-safe-merges` allows

A session may be removed (as a merge loser, or emptied by an explicit session) only
when all of these hold:

- `origin = 'inferred'`, with no name, goal or notes, and `user_edited = false`.
- No votes, comments, notifications or feed items name it (`entity_type = 'session'`).
- No `resource_grants` row shares it with someone (`kind = 'session'`).
- No row points at it from `integration_exports` (Strava and other exports),
  `app_workouts`, `session_workouts`, `session_health_kit_workouts`,
  `board_session_participants`, `activity_push_tokens`, `board_session_queues`,
  `session_boards` or `board_climb_events`. Those are every foreign key to
  `board_sessions.id` apart from the session's own ticks.

The session's ticks and its `resource_privacy` row are not history: a merge moves the
ticks to the survivor and intersects the two privacy policies, which never widens
who can see them. The check lives in
`packages/db/src/queries/sessions/inferred/removal-safety.ts` and runs inside the
window's own transaction, so `--simulate` and `--apply` judge the same snapshot.

One race stays open. A high-five or comment is written outside this transaction: the
writer checks that the session exists, then inserts a row with no foreign key. One
landing after the window's snapshot is invisible to the check and is not moved to the
survivor, and the serializable transaction does not fail on it, because the other
writer is not serializable. The row is left pointing at the removed session. Live
merges have the same gap. Step 4 of the resume runbook counts such rows.

`--simulate` prints `windows removing a session: N allowed, M refused` and warns
once per refused window with the user, the window start and what each refused
session still holds. Without the flag every such window counts as refused.
`--apply` prints the same line with the merges and emptied sessions it applied. A
refused window still fails its climber, who stops at that window (exit code 1, with
the usual retry command); its refused count is therefore a lower bound.

## Target and executable

The read-only Railway API preflight on 2026-09-07 confirmed these targets:

| Target | Name | ID |
| --- | --- | --- |
| Project | boardsesh | afceee45-0af1-46b3-abbe-8b9094c23bc6 |
| Environment | production | 8cd7204e-8ba4-4790-bb64-6a150971eacd |
| Backend | boardsesh-backend | 5912f97f-aa1e-4274-8fbf-eed5da0dceb9 |
| Database | PostGIS - PROD | 648faad6-ed14-4c51-8297-94179f8a237b |

The backend points at `postgis.railway.internal:5432/railway` and has
`INFERRED_SESSIONS_ENABLED=true`. Use the backend's injected connection inside
Railway. The API preflight succeeded through the HTTP client after the Railway CLI
timed out; no service configuration was changed.

After the PR is merged and deployed, open a backend shell with explicit targets:

```sh
railway ssh --project afceee45-0af1-46b3-abbe-8b9094c23bc6 \
  --environment 8cd7204e-8ba4-4790-bb64-6a150971eacd \
  --service 5912f97f-aa1e-4274-8fbf-eed5da0dceb9
```

The backend Docker image contains source and `tsx`, but does not install a global
`vp` executable. Run its native runtime command from `/app/packages/backend`:

```sh
cd /app/packages/backend
node --import tsx -e 'import("./src/build-release.ts").then(console.log)'
test -f src/scripts/backfill-inferred-sessions.ts
```

Match the stamped build release to the deployed commit containing these fixes.
Use the service's injected `DATABASE_URL`; never paste credentials into commands,
logs, or the PR. Confirm it targets the primary before running either mode.
Use one process. Arrange a persistent operator session and retain its output;
do not assume an SSH disconnect keeps a process alive.

## Read-only preflight

Confirm a recent recoverable database backup and record its timestamp. Record the
deployed commit, selected canary user, start time, and the following primary-DB
baseline through the normal database console:

```sql
BEGIN READ ONLY;
SELECT count(*) AS ticks,
       count(*) FILTER (WHERE session_id IS NULL) AS unassigned_ticks,
       count(DISTINCT user_id) FILTER (WHERE session_id IS NULL) AS eligible_users
FROM boardsesh_ticks;
SELECT origin, count(*) FROM board_sessions GROUP BY origin;
COMMIT;
```

In the backend shell, set a small process-local pool and a query timeout for the
direct PostgreSQL connection. `DB_STATEMENT_TIMEOUT_MS` is a startup parameter;
do not use it with a pooler that rejects startup parameters.

```sh
export DB_POOL_MAX=2 DB_STATEMENT_TIMEOUT_MS=30000
node --import tsx src/scripts/backfill-inferred-sessions.ts
node --import tsx src/scripts/backfill-inferred-sessions.ts --user "$BACKFILL_USER_ID" --simulate --delay-ms 50
node --import tsx src/scripts/backfill-inferred-sessions.ts --simulate --limit 10 --delay-ms 50
```

Choose canaries covering imported history, a lone tick far from the day's larger
run, an explicit session far from loose ticks, and a midnight-crossing run. Inspect
their plans. Require zero failures and zero proposed removals before applying to
those users. Simulation is a per-window snapshot; concurrent logging can change
the later apply plan. A full fleet simulation is useful for identifying blocked
accounts, but can take hours over a public connection.

## Repairing frozen edit guards

Run this once, after migration 0374 is deployed and before any backfill `--apply`. On
2026-09-07, about 386,000 Aurora- and Kilter-synced ticks from 576 climbers were assigned
to inferred sessions. Before 0374 that assignment bumped `updated_at`, so their edit guards
read it as a local edit and have skipped every upstream correction since. See
[Edit time versus sync cursor](inferred-sessions.md#edit-time-versus-sync-cursor).

`src/scripts/repair-tick-edited-at.ts` repairs only ticks with all four of:

- `origin` is not `native`;
- `COALESCE(edited_at, updated_at)` between `2026-09-06 23:16:00` and `2026-09-07 06:00:00` UTC;
- the Aurora guard, the Kilter guard or both read the tick as edited;
- that time equals, to the microsecond, the `created_at` of an inferred session the same
  climber owns. Both values are one transaction's `NOW()`.

On those rows it sets `edited_at` to the lowest non-null `*_synced_at`. It never writes
`updated_at` or `*_synced_at`, so phones re-pull nothing and no `logbook_changes` row is
written. Each batch (`--batch-size`, default 500) is one transaction. It holds the
climber's tick mutation lock and sets `boardsesh.tick_edited_at_repair`. A climber is
done when a batch writes nothing. A repaired tick stops matching, so a re-run skips it,
and a stopped run resumes with `--resume-from`. If the trigger did not keep the value, the
batch rolls back and the climber is reported as failed.

`--apply` lists every tick it changes in an undo list: tick id, uuid, old `edited_at`, new
`edited_at` and climber id, one CSV line each. The default path is
`tick-edited-at-repair-<start time>.csv` in the working directory; `--undo-file <path>`
picks another. The script creates the file before it writes anything, and stops if it
cannot, or if the file already exists. Each batch is appended and flushed before it
commits, so the list can name a tick whose batch then rolled back, but never misses one.
386k lines is about 50 MB.

What it leaves alone:

- 1,395 native ticks with the signature (878 Aurora-guard, 517 Kilter-guard). A native
  tick was logged in Boardsesh and linked upstream later. Push-back never sends a later
  Boardsesh edit upstream, so on these "edited since sync" may be true, and it is the
  only thing that keeps the next Aurora pull or Kilter redelivery from writing the older
  upstream copy over the climber's edit. On an imported tick the upstream copy is the
  original, so the same mistake costs much less.
- About 22,600 frozen ticks have no signature. About 12,400 of them are JSON-import ticks
  bumped by a status correction in the importer. That is a separate issue.
- Around 120 ticks carry the signature outside the window. A live reconcile can run
  inside the climber's own `updateTick` transaction, so there the signature cannot tell a
  regroup from that edit.
- A climber's real edit made before 2026-09-07 that the bump overwrote looks like the
  bump. Among provider ticks created after the backfill, 0.2 to 0.4% read as edited, so
  expect at most about a thousand and probably far fewer. Railway backup
  `10d445c1-73d7-45c6-ad9c-1a60cce894bd` (2026-09-06T23:16:54Z) holds the pre-bump rows, if
  someone needs the exact list. The same applies to a live `updateTick` edit inside the
  window that also created an inferred session.

One hidden Aurora twin (one climber) is hidden today only because its survivor reads as
edited. After the repair it shows again in server reads, with no phone re-pull.

### Read-only checks

In a `READ ONLY` transaction on the replica or the primary's console, confirm 0374 is
live and record the baseline:

```sql
BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;
SELECT count(*) AS edited_at_trigger
  FROM pg_trigger
 WHERE tgrelid = 'boardsesh_ticks'::regclass AND tgname = 'trg_boardsesh_ticks_set_edited_at';
SELECT pg_get_functiondef('set_boardsesh_ticks_edited_at'::regproc) LIKE '%tick_edited_at_repair%'
       AS repair_setting_honoured;
SELECT
  count(*) FILTER (WHERE COALESCE(edited_at, updated_at) > aurora_synced_at) AS aurora_frozen,
  count(*) FILTER (WHERE COALESCE(edited_at, updated_at) > kilter_synced_at) AS kilter_frozen,
  count(*) FILTER (WHERE COALESCE(edited_at, updated_at) > LEAST(aurora_synced_at, kilter_synced_at))
    AS either_frozen,
  count(*) FILTER (
    WHERE origin <> 'native'
      AND COALESCE(edited_at, updated_at) > LEAST(aurora_synced_at, kilter_synced_at)
      AND COALESCE(edited_at, updated_at) BETWEEN '2026-09-06 23:16:00' AND '2026-09-07 06:00:00'
      AND EXISTS (
        SELECT 1 FROM board_sessions s
         WHERE s.created_by_user_id = t.user_id
           AND s.origin = 'inferred'
           AND s.created_at = COALESCE(t.edited_at, t.updated_at))
  ) AS repairable
FROM boardsesh_ticks t;
COMMIT;
```

`edited_at_trigger` must be 1 and `repair_setting_honoured` true. On 2026-12-15 the replica
gave 389,906 Aurora-frozen, 28,925 Kilter-frozen and 408,763 either. 386,070 carried the
signature, and 384,675 of those are not native. Expect `repairable` slightly under
384,675: a live reconcile that regroups one of these ticks before 0374 deploys moves it
off the signature. The script prints the same counts, split per guard.

### Run

Open the backend shell as in [Target and executable](#target-and-executable), after the
repair PR is deployed. Keep this one shell for the whole repair: the undo lists live on
the container's disk, and the next deploy or restart removes them. Every push to main
deploys the backend, so hold merges to main until the fleet run ends. Copy the canary
and 10-climber lists off (below) as soon as each run finishes, not at the end.

```sh
railway ssh --project afceee45-0af1-46b3-abbe-8b9094c23bc6 \
  --environment 8cd7204e-8ba4-4790-bb64-6a150971eacd \
  --service 5912f97f-aa1e-4274-8fbf-eed5da0dceb9
```

```sh
cd /app/packages/backend
test -f src/scripts/repair-tick-edited-at.ts
export DB_POOL_MAX=2 DB_STATEMENT_TIMEOUT_MS=30000
node --import tsx src/scripts/repair-tick-edited-at.ts
```

The run without flags simulates. It prints the before counts, the projected after counts
and the number of climbers, and writes nothing. The two fleet scans set their own
five-minute statement timeout. Pick a small canary from the climbers it would touch:

```sql
BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;
SELECT t.user_id, count(*) AS repairable
  FROM boardsesh_ticks t
 WHERE t.origin <> 'native'
   AND COALESCE(t.edited_at, t.updated_at) > LEAST(t.aurora_synced_at, t.kilter_synced_at)
   AND COALESCE(t.edited_at, t.updated_at) BETWEEN '2026-09-06 23:16:00' AND '2026-09-07 06:00:00'
   AND EXISTS (SELECT 1 FROM board_sessions s
                WHERE s.created_by_user_id = t.user_id AND s.origin = 'inferred'
                  AND s.created_at = COALESCE(t.edited_at, t.updated_at))
 GROUP BY t.user_id
 ORDER BY count(*)
 LIMIT 5;
COMMIT;
```

Then, in the backend shell, with `REPAIR_USER_ID` set to one of those climbers:

```sh
node --import tsx src/scripts/repair-tick-edited-at.ts --user "$REPAIR_USER_ID"
node --import tsx src/scripts/repair-tick-edited-at.ts --user "$REPAIR_USER_ID" --apply --undo-file repair-canary.csv
node --import tsx src/scripts/repair-tick-edited-at.ts --user "$REPAIR_USER_ID" --apply --undo-file repair-canary-rerun.csv
wc -l repair-canary.csv repair-canary-rerun.csv
```

The first apply should end with `repairable` 0 for that climber and each guard down by its
"with the signature" count. Its list has a header plus one line per repaired tick. The
second apply should repair 0 ticks, and its list holds only the header. Spot-check the
canary:

```sql
BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;
SELECT t.user_id, t.uuid, t.updated_at, t.edited_at, t.aurora_synced_at, t.kilter_synced_at
  FROM boardsesh_ticks t
 WHERE t.edited_at = LEAST(t.aurora_synced_at, t.kilter_synced_at)
   AND t.updated_at BETWEEN '2026-09-06 23:16:00' AND '2026-09-07 06:00:00'
   AND EXISTS (SELECT 1 FROM board_sessions s
                WHERE s.created_by_user_id = t.user_id AND s.origin = 'inferred'
                  AND s.created_at = t.updated_at)
 ORDER BY t.updated_at
 LIMIT 20;
COMMIT;
```

Only repaired ticks match this, so after the canary every row belongs to that climber.
`updated_at` is still the 2026-09-07 instant and `edited_at` is the earlier sync time.

### Fleet run, paced

The repair rewrites about 384k rows of a table with 17 indexes and full pages, so most
updates are not HOT: about 384k new heap rows and several million index entries. The
review estimated 1 to 2 GB of WAL; that is not measured. Lock time is not the concern
(one batch is one climber's lock for at most 500 rows). The standby and its slot are.

Run the fleet at the quietest hour of the day for the database (pick it from the last
week's CPU graph), with `--delay-ms 250`. The run is about 1,100 batches and 580
climbers, so the delay adds about seven minutes.

```sh
node --import tsx src/scripts/repair-tick-edited-at.ts --apply --limit 10 --delay-ms 250 --progress-every 1 --undo-file repair-batch-10.csv
node --import tsx src/scripts/repair-tick-edited-at.ts --apply --delay-ms 250 --progress-every 25 --undo-file repair-fleet.csv
```

While it runs, watch database CPU, lock waits, standby replay lag and the WAL the
standby's slot retains. Replay lag, on the standby (the homelab replica):

```sql
SELECT pg_is_in_recovery() AS standby,
       now() - pg_last_xact_replay_timestamp() AS replay_lag,
       pg_size_pretty(pg_wal_lsn_diff(pg_last_wal_receive_lsn(), pg_last_wal_replay_lsn())) AS received_not_replayed;
```

Retained WAL, on the primary:

```sql
BEGIN TRANSACTION READ ONLY;
SELECT slot_name, active, wal_status,
       pg_size_pretty(pg_wal_lsn_diff(pg_current_wal_lsn(), restart_lsn)) AS retained_wal,
       pg_size_pretty(safe_wal_size) AS room_before_slot_is_lost
  FROM pg_replication_slots;
SELECT application_name, state, replay_lag,
       pg_size_pretty(pg_wal_lsn_diff(pg_current_wal_lsn(), replay_lsn)) AS replay_behind
  FROM pg_stat_replication;
COMMIT;
```

The `boardsesh_homelab_dr` slot is capped at 16 GiB
([DR architecture](../operations/postgres-dr-architecture.md)). Stop the run (Ctrl-C;
the open batch rolls back) if `retained_wal` passes 4 GiB, `wal_status` is not
`reserved`, or replay lag keeps growing past five minutes. Resume later with the printed
`--resume-from` and a larger `--delay-ms`. A manual stop prints no `--resume-from`:
re-run the same command with a new `--undo-file` (repaired ticks no longer match, so it
picks up where it stopped), or pass the last progress line's `last=` id as
`--resume-from`. Expect index bloat until autovacuum catches up.

A failure is logged with the climber's id. The run continues and ends with a
`--resume-from` retry command and exit code 1. Every run, retries included, needs a new
`--undo-file`. Re-run the read-only checks at the end: `repairable` should be 0, or the
few signature ticks that changed while the run was going.

Before closing the shell, list the undo files, then copy each one to your machine and
compare checksums. A line count can match a copy whose line endings a terminal turned
into CRLF, and the undo refuses such a file:

```sh
sha256sum /app/packages/backend/repair-*.csv
```

```sh
railway ssh --project afceee45-0af1-46b3-abbe-8b9094c23bc6 \
  --environment 8cd7204e-8ba4-4790-bb64-6a150971eacd \
  --service 5912f97f-aa1e-4274-8fbf-eed5da0dceb9 \
  -- cat /app/packages/backend/repair-fleet.csv > repair-fleet.csv
shasum -a 256 repair-fleet.csv
```

Keep the copies with the run's notes. They hold tick and climber ids, nothing else.

### Undo

The undo reads a list and puts each tick's old `edited_at` back, under the same setting,
so `updated_at` and the change feed stay put. It only touches ticks that still hold the
value the repair wrote. A tick that a later content edit or provider correction changed
keeps its newer value. Copy the list back onto the container if it is gone, then simulate
and apply:

```sh
node --import tsx src/scripts/repair-tick-edited-at.ts --undo repair-fleet.csv
node --import tsx src/scripts/repair-tick-edited-at.ts --undo repair-fleet.csv --apply --delay-ms 250
```

The undo restores the edit guard, not the tick. Once a provider sync has written a
correction onto a repaired tick, putting `edited_at` back does not bring the old content
back.

## Apply, after explicit production approval

Before any `--apply`, confirm production has migration 0374 (`boardsesh_ticks.edited_at`
and its trigger), and that [the edited_at repair](#repairing-frozen-edit-guards) has run. Without 0374 every Aurora or
Kilter tick the backfill regroups reads as locally edited and stops taking upstream
corrections. Without the repair, regrouping a tick frozen on 2026-09-07 copies its false
edit time forward. See
[Edit time versus sync cursor](inferred-sessions.md#edit-time-versus-sync-cursor).

First run one reviewed canary:

```sh
node --import tsx src/scripts/backfill-inferred-sessions.ts --user "$BACKFILL_USER_ID" --apply --delay-ms 50 --progress-every 1
```

Inspect that climber's Sessions and logbook: every tick appears, gaps over eight
hours separate automatic groups, and existing session edits and comments remain.
Re-run the same canary command: it should create zero sessions and preserve IDs.
If both passes succeed, proceed with a bounded batch, then the fleet:

```sh
node --import tsx src/scripts/backfill-inferred-sessions.ts --apply --limit 10 --delay-ms 50 --progress-every 1
node --import tsx src/scripts/backfill-inferred-sessions.ts --apply --delay-ms 50 --progress-every 10
```

Watch database CPU, connection usage, lock waits, backend errors, and per-user
failures. Stop on sustained load or unexpected grouping; increase the delay before
resuming. No deployment, merge, or flag change starts these commands automatically.

## Verify and recover

Repeat the baseline queries and inventory. On a quiet database, tick count should
be unchanged and unassigned ticks should fall to zero except explicitly recorded
failed users. Live imports can add unassigned ticks while the backfill runs; run a
fresh inventory without `--resume-from` afterwards to catch earlier IDs.

Check assignment integrity using read-only queries:

```sql
BEGIN READ ONLY;
SELECT count(*) AS dangling_assignments
FROM boardsesh_ticks t LEFT JOIN board_sessions s ON s.id = t.session_id
WHERE t.session_id IS NOT NULL AND s.id IS NULL;
SELECT count(*) AS invalid_inferred_sessions
FROM board_sessions s
WHERE s.origin = 'inferred'
  AND (s.status <> 'ended' OR s.anchor_tick_id IS NULL
       OR NOT EXISTS (SELECT 1 FROM boardsesh_ticks t
                      WHERE t.id = s.anchor_tick_id AND t.session_id = s.id));
COMMIT;
```

Compare these counts with the preflight baseline too; pre-existing anomalies need
their own investigation. Preserve before/after session IDs for each canary.

Each successful window is already committed. An interruption rolls back only the
in-flight window. Retry the last `starting user=...` with `--user` first, or use
the emitted inclusive recovery command after a completed run with failures. It
points at the first failed user, not the last user visited. Keep the same mode,
delay, and any user limit. Serialization or anchor conflicts can be retried after
the concurrent writer completes; removal/explicit-assignment/truncation failures
need investigation rather than repeated blind retries.

Disabling `INFERRED_SESSIONS_ENABLED` stops ordinary reconciliation but does not
undo committed backfill assignments. There is no destructive undo command here.
If grouping is wrong, stop, preserve logs and the backup, and review a targeted
repair or recovery separately. Never delete inferred sessions as an ad-hoc rollback.


## Recorded read-only preflight, 2026-09-07

The corrected script was sampled against production with read-only transactions:
459,745 total ticks; 436,163 unassigned ticks; 2,530 eligible users.

The selected canary has 487 ticks and 55 explicit sessions. The first simulation
caught the planner moving a tick between explicit sessions in the same timing run.
The planner now preserves assigned ticks and attaches only loose ticks to the
nearest eligible explicit session. A repeated read-only simulation completed:

| Measure | Result |
| --- | --- |
| Reconciliation windows | 48 |
| New inferred sessions planned | 5 |
| Explicit-assigned groups / ticks | 56 / 476 |
| Merges / emptied sessions / failures | 0 / 0 / 0 |
| New-session tick count p50 / max | 2 / 4 |

The 56 groups can refer to 55 explicit sessions: multiple timing runs can belong
to the same explicit session. This is not a count of new explicit sessions.
No production writes were made during this read-only preflight. The subsequent
authorized execution is recorded below.

PostgreSQL also emitted a pre-existing collation-version mismatch notice during
this read. No collation, index, or database changes were made as part of this task.

## Authorized execution, 2026-09-07

The operator explicitly authorized running the reviewed local revision
`87f7fbcc0e7359f9c5feaaa19572f2b6d7a4140a` before merge. A native Railway backup
was created at `2026-09-06T23:16:54.101Z`, ID
`10d445c1-73d7-45c6-ad9c-1a60cce894bd`.

The canary created five sessions and assigned all 34 loose ticks, preserving its
487 ticks. Repeating the apply created zero sessions and left the complete
tick-to-session assignment checksum unchanged. A ten-climber batch then created
82 sessions across 104 windows with zero failures.

A read-only audit covered all 87 generated sessions and their 559 member ticks:
zero empty sessions, incorrect owners, invalid anchors, timestamp mismatches, or
lifecycle mismatches. Replanning all 1,250 ticks across these 11 climbers proposed
zero creations, merges, removals, or reassignments, with no missing or duplicate
planned ticks. Production-wide dangling-assignment and invalid-inferred-session
counts remained zero. These were database checks; no visual app QA was performed.

After explicit full-fleet approval, a single process started at
`2026-09-06T23:49:14.875038Z` for the remaining 2,519 eligible climbers. It was
stopped at `2026-09-07T00:34:56.756892Z` after the operator identified that UTC-day
absorption could join an evening session to the following local morning. Completed
windows remain committed; the unfinished transaction rolled back. The snapshot at
pause had 428,393 unassigned ticks and 2,504 eligible climbers.

A move to Railway's private database network was prepared and a read-only canary
completed there. No Railway apply worker started. The temporary SSH key was revoked
and its local private key removed. The backfill remains paused for the eight-hour
policy change and an audit of already-written assignments. The previous audit
validated storage and consistency with the former algorithm; it did not establish
that its same-UTC-day assumptions reflected separate visits to the wall.

### Eight-hour audit before resuming

At `2026-09-07T01:37:09.505Z`, a read-only audit covered the 27 climbers present
in operator logs plus four other owners of recently created inferred sessions:
31 climbers, 14,438 ticks, and 727 inferred sessions created since the preflight.
This includes concurrent live inference; the 727 are not all backfill creations.

Four recent inferred sessions contain gaps over eight hours. Replanning complete
histories proposes five inferred-session merges, zero emptied sessions, and 44
already-assigned inferred ticks changing destination across four climbers. It
also proposes 564 new sessions, including groups from 5,388 still-unassigned ticks;
those new-session totals are not solely repairs.

The audit found zero empty recent sessions, ownership errors, invalid anchors,
timestamp/lifecycle mismatches, moved explicit ticks, missing/duplicate planned
ticks, or prospective inferred gaps over eight hours. Applying the plan in memory
and reconciling it again proposed zero further changes. No production repair was
written. Merge/removal guards remain enabled pending a reviewed repair.

Ticks already absorbed into explicit sessions have no assignment provenance, so
this audit cannot distinguish those from deliberately assigned members. Existing
explicit assignments remain fixed under the approved policy.

The four splits move eight ticks into four new sessions while retaining each original
session's anchor. Their largest internal gaps are 8.41, 10.65, 15.10, and 17.22 hours.
The five proposed merge losers contain 36 ticks in total and have no names, edits,
comments, or votes. These are concrete repair candidates, not authorized removals;
the backfill's removal guard remains in place.

## Resuming the fleet backfill

The repairs the audit asked for are now code: the four split sessions need no
removal, so the normal planner fixes them, and the five merges have losers with no
name, edits, comments or votes, so `--allow-safe-merges` lets them through. The
backend must run a build containing both. The owner runs every step below; each
write step needs explicit production approval. Use the targets, shell, pool settings
and persistent operator session from [Target and executable](#target-and-executable)
and [Read-only preflight](#read-only-preflight). Confirm a recent recoverable backup
first and record its timestamp.

1. Read-only inventory. In the backend shell, from `/app/packages/backend`:

   ```sh
   node --import tsx -e 'import("./src/build-release.ts").then(console.log)'
   export DB_POOL_MAX=2 DB_STATEMENT_TIMEOUT_MS=30000
   node --import tsx src/scripts/backfill-inferred-sessions.ts
   ```

   Record the baseline queries from the preflight section and the step 4 queries
   too, so the results can be compared.

2. Simulate with safe merges allowed:

   ```sh
   node --import tsx src/scripts/backfill-inferred-sessions.ts --simulate --allow-safe-merges --delay-ms 50 --progress-every 50
   ```

   Require `0 failure(s)` and `windows removing a session: N allowed, 0 refused`.
   Each refused window is logged with its user and what blocks it; leave those users
   for a reviewed repair rather than retrying. A full simulation can take hours.

3. Apply, canary first, then a bounded batch, then the fleet:

   ```sh
   node --import tsx src/scripts/backfill-inferred-sessions.ts --user "$BACKFILL_USER_ID" --apply --allow-safe-merges --delay-ms 50 --progress-every 1
   node --import tsx src/scripts/backfill-inferred-sessions.ts --apply --allow-safe-merges --limit 10 --delay-ms 50 --progress-every 1
   node --import tsx src/scripts/backfill-inferred-sessions.ts --apply --allow-safe-merges --delay-ms 50 --progress-every 10
   ```

   Choose a canary with one of the audited merges. Re-run its command: it should
   create zero sessions and apply zero merges. Watch database CPU, connections, lock
   waits and backend errors; stop and raise `--delay-ms` on sustained load. After a
   failure, use the emitted retry command, which keeps `--allow-safe-merges`.

4. Read-only verification through the normal database console:

   ```sql
   BEGIN READ ONLY;
   -- Unassigned ticks by source: expect close to zero, apart from refused users
   -- and imports that landed while the backfill ran.
   SELECT origin,
          count(*) FILTER (WHERE session_id IS NULL) AS unassigned_ticks,
          count(*) AS ticks
   FROM boardsesh_ticks
   GROUP BY origin
   ORDER BY origin;
   -- Inferred sessions with a gap over eight hours between consecutive ticks: expect 0.
   SELECT count(DISTINCT session_id) AS inferred_sessions_with_gap
   FROM (
     SELECT t.session_id,
            t.climbed_at - lag(t.climbed_at) OVER (
              PARTITION BY t.session_id ORDER BY t.climbed_at, t.id
            ) AS gap
     FROM boardsesh_ticks t
     JOIN board_sessions s ON s.id = t.session_id AND s.origin = 'inferred'
   ) gaps
   WHERE gap > interval '8 hours';
   -- Ticks pointing at a session that no longer exists: expect 0.
   SELECT count(*) AS dangling_assignments
   FROM boardsesh_ticks t LEFT JOIN board_sessions s ON s.id = t.session_id
   WHERE t.session_id IS NOT NULL AND s.id IS NULL;
   -- High-fives and comments on a session that no longer exists: expect the step 1
   -- baseline (0 on the replica on 2026-12-15). A higher count is a row that landed
   -- while its session was being merged; move it to the survivor in a reviewed repair.
   SELECT 'votes' AS source, count(*) AS orphaned
   FROM votes v
   WHERE v.entity_type = 'session'
     AND NOT EXISTS (SELECT 1 FROM board_sessions s WHERE s.id = v.entity_id)
   UNION ALL
   SELECT 'comments', count(*)
   FROM comments c
   WHERE c.entity_type = 'session'
     AND NOT EXISTS (SELECT 1 FROM board_sessions s WHERE s.id = c.entity_id);
   COMMIT;
   ```

   The invalid-inferred-session count does not start at zero: on 2026-12-15 the replica
   held 116 inferred sessions with no ticks left, each left behind when the
   session lost its last tick (see Known gaps in [inferred-sessions.md](inferred-sessions.md)).
   None had votes, comments or feed items. Compare with the step 1 baseline.

   Run the invalid-inferred-session query from [Verify and recover](#verify-and-recover)
   as well, then a fresh inventory without `--resume-from` to catch climbers whose
   ticks arrived during the run.
