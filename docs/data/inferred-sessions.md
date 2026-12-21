# Inferred sessions

A climber who never presses **Start** still climbs in sessions. Inferred sessions
reconstruct them from tick timing, so the Sessions tab reflects what someone actually
did rather than only what they remembered to announce.

This replaces an earlier implementation removed in **#2663**. Read
[What went wrong the first time](#what-went-wrong-the-first-time) before changing
anything here — most of the design exists to avoid a specific failure that already
happened once.

## The rule

Automatic grouping joins consecutive ticks from the same climber when their gap is
**eight hours or less** (`SESSION_GAP_MS`). A gap **over eight hours** is a hard
boundary, including for lone ticks and loose ticks near an explicit session.
Calendar dates never override this boundary.

Existing explicit assignments remain authoritative, even if someone deliberately
keeps a session across a longer gap. Within each connected run, unassigned or inferred
ticks join the nearest explicitly assigned tick's session; ties go to the earlier
tick. Separate explicit sessions keep their original members.

Eight hours is a product heuristic for separating overnight breaks, not proof that
someone slept or returned to the wall. It can still join two visits less than eight
hours apart. Since grouping uses elapsed time, the same evening-to-morning gap has
the same result in every timezone. PostgreSQL timestamps are parsed consistently as
UTC; UTC calendar dates are only used to pad database reads for legacy repair.

## Where they live

Inferred sessions are rows in **`board_sessions`**, marked `origin = 'inferred'`. They
are not a separate table.

That single decision is what keeps the read path simple: `boardsesh_ticks.session_id`
remains the only expression of session membership, so the feed, the detail query, every
batch enricher, votes, comments and `validateEntityExists` all work on them unchanged,
with no new join and no discriminating branch.

An inferred row is always already over: `status = 'ended'`, `started_at` / `ended_at`
from its first and last tick, `is_permanent = false`, `board_path = NULL` (its ticks may
span several boards, so there is no one path to record).

**Every live-session path must scope itself to `origin = 'explicit'`** — the auto-end
sweep, the join guard, the leader checks, presence, queues, push targeting. An inferred
row reaching any of those is a bug.

A DB-level `CHECK` constraint (`board_sessions_explicit_board_path_check`) backs up the
application-level guard: `origin <> 'explicit' OR board_path IS NOT NULL`. It doesn't stop an inferred row leaking into a live-session path — that's still
the origin guard's job — but it does stop an explicit row from ever losing its board
path, which is the shape that would make `toLiveSession` (session-discovery.ts) silently
return null for what should be a live session.

### Identity: `anchor_tick_id`

A session's identity is pinned to the lowest `boardsesh_ticks.id` it held when created.
Tick ids are `bigserial`, assigned at insert and never reassigned, so the anchor holds
still even as the run reshapes around it.

This matters because **out-of-order arrival is normal, not exceptional**: 96 % of
`kilter_pull` ticks and every MoonBoard import land back-dated by more than a day. A
session's first *climb* changes often; its first *row* does not.

## Reconciliation

`@boardsesh/session-inference` is pure TypeScript with no database access, so the
algorithm is testable in isolation. Callers load a window, call `reconcileWindow`, and
apply the result in one transaction. The database half (window loading, privacy,
writes) lives in `@boardsesh/db/queries/sessions/inferred`, so the backend and the
sync workers can call the same `reconcileInferredSessions` inside their own transactions.
It takes an optional `logger` (the backend passes its winston logger; `console`
otherwise).

```
expandReconciliationWindow(ticks, from, to)
  include whole UTC days, expanding connected runs across midnight
  stop only at a >8h gap across different UTC days on BOTH sides
    → include legacy same-day session anchors when splitting old assignments

reconcileWindow({ ticks, existingInferred, existingExplicit })
  → runs              each run and the session it belongs to
                      (sessionId null ⇒ caller mints a new session)
  → merges            {survivorId, loserId} — re-point social rows, THEN delete
  → emptiedSessionIds sessions an explicit session took every tick from
```

A read window can hold several sessions; it does not group them together. Whole-day
padding keeps anchors from the former same-day grouping policy visible when old
sessions split, and the loader also pulls in the other runs of any inferred session in
the window (see [Removing a bridge](#removing-a-bridge)). The database loader widens
up to a 192-hour radius; if the result is still clipped, live inference leaves
assignments unchanged so the tick write can commit. The backfill reports a failure
and leaves that window untouched. Database `climbed_at` strings are interpreted as UTC on every host.

The window is the important part. Reconciling always decides about complete runs, so a
tick inserted anywhere — mid-run, before the first, bridging two — produces a correct
answer rather than a locally-plausible one.

`reconcileWindow` is idempotent: re-running it over its own output changes nothing, so
every writer can call it — save, edit, delete, importers, and the offline outbox drain.

That idempotency is **sequential**. Two writers reconciling the same previously
unassigned run both read `sessionId: null` and both try to create a session, so the
unique partial index on `board_sessions.anchor_tick_id` (where `origin = 'inferred'`)
settles it: the loser's insert fails and it retries the window, finding the anchor and
inheriting the row. Callers must therefore treat a unique violation on that index as a
retry signal, not an error.

### Merges

When a back-dated tick bridges two inferred sessions, one absorbs the other. The
survivor is whichever the climber has edited (`user_edited`), and otherwise the earlier
anchor, so the outcome never depends on row order.

**Always re-point votes and comments onto the survivor before deleting the loser.** The
old implementation deleted emptied sessions outright, orphaning their social rows and
leaving migration `0120` to sweep up the debris.

### Removing a bridge

Deleting or moving the tick that bridged two runs leaves one inferred session's ticks
on both sides of a new gap, often on different UTC days. The window loader therefore
follows every inferred session its ticks point at, or that is anchored on one of them.
When such a session has ticks the window did not load, it loads the run around them
too and reconciles the runs together. The half holding the anchor keeps the session,
its name, votes and comments; the other half gets a new inferred session that copies
its audience. Explicit sessions are not followed: their assigned ticks never move, and
a permanent session can span months.

Following stops after eight runs. A session scattered further than that counts as a
clipped window: live writes leave assignments unchanged and the backfill refuses it.

Known gaps: deleting the anchor tick itself leaves no half to claim the session, so
every run is rebuilt under a new id and the old session, with its votes and comments,
is removed as emptied. Removing the last tick of an inferred session leaves its row
behind with no ticks: the window is empty, so nothing looks for the session.

## Rollout

Reconciliation is gated on **`INFERRED_SESSIONS_ENABLED=true`** in the backend
environment. Inference uses this deploy-time environment toggle rather than
PostHog evaluation; unsetting it is the rollback. Other backend surfaces can
read their own flags, as described in [feature flags](../operations/feature-flags.md).

Production is meant to run with it on; the value lives in the deploy environment, not
in this repo, so check it there before relying on it. The historical backfill (#5194)
ran as a canary and a partial batch, and the full-fleet run is paused pending the
eight-hour repair; see [inferred-sessions-backfill.md](inferred-sessions-backfill.md)
for what remains. With it off,
`reconcileInferredSessions` returns immediately: no rows are written and no query is
issued. Nothing already written is undone.

Inferred sessions are ordinary `board_sessions` rows, so the session feed and detail
queries return them with no extra branch. A climber's loose ticks therefore show up
as sessions in the Sessions tab without pressing Start.

The tick writers call it inside their own transaction, so a climb and its session
assignment commit or roll back together:

| writer | when |
| --- | --- |
| `saveTick` | on the new tick's `climbed_at` |
| `updateTick` | on the old and the new `climbed_at` — an edit can move a tick between runs |
| `deleteTick` | on each removed tick's `climbed_at` — a deletion can split a run |

**Locking.** Every writer that groups sessions or moves a tick's `climbed_at` takes the
per-user tick lock (`acquireUserTickMutationLock`) first in its transaction, before any
tick, board or climb row lock:

- the three resolvers above, through `lockTicksForLiveMutation`
  (`packages/backend/src/graphql/resolvers/ticks/tick-mutation-concurrency.ts`);
  `saveTick` takes this lock when `INFERRED_SESSIONS_ENABLED` is `true` or
  `BOARDSESH_CLIMB_OPINIONS` is `write` or `read`. Current opinions must
  serialize with imports and withdrawals even when grouping is off.
- the Kilter and Aurora pull appliers and the MoonBoard account import;
- the Aurora JSON export, in its tick write transaction, which also takes the
  first-import stamp there;
- the MoonBoard CSV import's grouping transactions (`reconcileCommittedImportedTicks`);
- the historical backfill, per window.

Without the lock, a tick logged during that climber's import was grouped under read
committed while the import's ticks were still uncommitted, so it could commit without a
session or meet the import's grouping in a deadlock. With it, the save waits for the
batch to commit, then groups against it. Other climbers never wait.

The live resolvers wait at most 5 s (`LIVE_TICK_LOCK_TIMEOUT_MS`), under both client
deadlines (20 s interactive, 30 s outbox), so a blocked save never parks a pooled
connection for long or gets replayed while the first attempt still waits. A save that
gives up answers `TICK_LOCK_BUSY`, which the offline outbox retries with the same uuid.
A wait over 1 s is logged. Importers, pull batches and the backfill wait as long as it
takes: nobody is watching a screen for them. Expect short waits in normal use too: the
feed fan-out after a send and a routine pull batch hold the same lock.

Some writers stay outside the protocol, and why that is safe:

- the MoonBoard CSV batch inserts commit one batch at a time with no transaction; a live
  save that lands between them sees the committed rows, and the locked grouping after the
  inserts regroups the run;
- board merges re-point `board_id` and keep `climbed_at` and `session_id`;
- Kilter push-back writes upstream Kilter ids and sync stamps only. Its multi-row `UPDATE` can meet a
  grouping's `session_id` rewrite in a row-lock deadlock; push-back is off by default,
  so that stays a known gap rather than part of this protocol.

The backfill keeps its serializable transaction (a session it deletes cannot cascade
over a row that arrived after its removal check), so its lock statement fixes the
snapshot before the wait ends. A window that waited is retried on a fresh snapshot when
it fails with 40001 or an anchor race.

The importers and the comp logbook writer reconcile too, once per batch they write rather than once per tick:

| writer | source | batch | runs in |
| --- | --- | --- | --- |
| Kilter user sync (`applyLogs`) | `kilter_pull` | one PowerSync flush | the flush transaction |
| Aurora user sync (`applyAuroraAscents`, `applyAuroraBids`) | `aurora_pull` | one ascents or bids page | the page transaction |
| Aurora JSON export (`importJsonExportData`) | `json_import` | the whole file | its write transaction |
| MoonBoard account import (`applyMoonBoardLogbook`) | `moonboard_import` | the whole snapshot | the import transaction |
| MoonBoard CSV (`importMoonBoardExportData`) | `moonboard_import` | the whole file | its own transaction, after the inserts |
| Comp logbook writer (`applyCompTicksForUser`) | `comp` | one climber's ticks for one comp category | that climber's write transaction |

Each passes the `climbed_at` of every tick it inserted, moved or deleted to
`reconcileImportedTicks` (`packages/db/src/queries/sessions/inferred/imported-ticks.ts`).
A tick it only relabelled (a claim of an existing tick) keeps its time and its session,
so it is left out. The comp writer passes both the old and the new time of a tick it updates, whether or not
the time moved (see `docs/product/gym-comps.md`, "Logbook ticks"). Nothing else in
the repo writes non-native ticks with a new time: the board merges, push-back and offline
stamps keep `climbed_at` as it is.

**Windows.** The batch's times are sorted and cut wherever two neighbours are a
reconciliation boundary (over eight hours apart and on different UTC days). Each piece
gets one `reconcileInferredSessions` call, at its first time. The reconciler widens from
there to the complete run anyway, so a time an earlier call already reached is skipped.
A far run the call loaded only by following a session ([Removing a bridge](#removing-a-bridge))
does not count as reached: the ticks before it were never loaded.
A later time of the same piece that the call did not reach gets a call of its own: a
tick the batch deleted or moved away can sit between two new ticks that are now over a
boundary apart. A three-year Kilter history is about one call per climbing day it touched;
a climber who climbs every few hours for a fortnight is one window, and a window the
loader still finds clipped after widening is refused with a warning instead of split.

**Failure.** A reconcile failure never loses the import. The happy path runs every
window in one savepoint (on a pool, one transaction), so a large import costs one
subtransaction rather than one per window. If that savepoint fails, each window is
replayed in its own savepoint; an anchor race (unique violation on
`board_sessions_anchor_tick_idx`) is retried up to three times, and a window that still
fails is logged and left ungrouped. Ticks written without a session are fixed the next
time any writer touches that window, or by the backfill script.

Importers running as restricted worker roles need the session tables too:
`PROVIDER_SYNC_GRANTS` carries `INFERRED_SESSION_GRANTS`, and
`packages/backend/src/services/__tests__/job-queue-roles-sessions.test.ts` runs the
reconciler as such a role through a mint, a merge and an emptied session.

### Edit time versus sync cursor

Reconciling rewrites `session_id` on ticks that already exist, many of them synced
from Aurora or Kilter. `trg_boardsesh_ticks_set_updated_at` bumps `updated_at` for
that, and it has to: offline pull pages on `(updated_at, id)`, so a phone only sees a
regroup when `updated_at` moves.

The provider edit-clobber guards used to read the same bump as "the climber edited
this here since the last sync" (`updated_at > aurora_synced_at` / `kilter_synced_at`)
and skipped every later upstream correction to the tick for good. They now read
`COALESCE(edited_at, updated_at)` (`tickEditedAt` in `@boardsesh/db/queries`; raw SQL
spells it out). `edited_at` belongs to the trigger from migration 0374:

| update | `updated_at` | `edited_at` |
| --- | --- | --- |
| content column changes | `NOW()` | `NOW()`, the same instant |
| only `session_id` changes (reconcile, or the session row's `ON DELETE SET NULL`) | `NOW()` | `COALESCE(old edited_at, old updated_at)` |
| only sync bookkeeping, `board_id` or an explicit `updated_at` | unchanged or as written | unchanged |
| `edited_at` only, under `SET LOCAL boardsesh.tick_edited_at_repair = 'on'` | unchanged | as written |
| insert | as written | NULL, read as `updated_at` |

0374 also adds `edited_at` to the updated_at trigger's ignore list, so the repair write
does not re-ship a tick to phones or write a `logbook_changes` row. Only a reviewed repair
script sets that setting.

The carry-forward keeps rows that were never wrongly bumped correct without a backfill:
the first regroup a tick sees pins its pre-bump `updated_at`. It cannot help a tick whose
`updated_at` was already bumped before 0374 shipped. Such a tick keeps a NULL `edited_at`
and still reads as edited, and its next regroup copies the false time into `edited_at`.

Production already has those ticks. The backend runs with `INFERRED_SESSIONS_ENABLED=true`
([inferred-sessions-backfill.md](inferred-sessions-backfill.md#target-and-executable)).
A read-only replica check on 2026-12-15 found about 386,000 Aurora- and Kilter-synced
ticks, from 576 climbers, assigned to inferred sessions on 2026-09-07 between 02:00 and
05:00 UTC. They read as edited only because of that bump: their `updated_at` equals, to
the microsecond, the `created_at` of their own inferred session. The docs do not record
which process assigned them. About 22,600 further synced ticks read as edited with no
such signature, and the repair leaves them alone.

The order is:

1. Deploy 0373 and 0374.
2. Run the edited_at repair
   ([runbook](inferred-sessions-backfill.md#repairing-frozen-edit-guards)).
3. Only then resume the historical backfill or enable reconciliation in the importers.
   Every tick either one regroups before the repair carries the false edit time forward.

## Historical backfill

The manual script, production preflight, canary, and recovery procedure are in
[inferred-sessions-backfill.md](inferred-sessions-backfill.md). It defaults to a
read-only inventory; `--simulate` plans grouping and `--apply` commits one complete
window at a time. The backfill refuses windows that remove existing sessions unless
`--allow-safe-merges` is set and every removed session is an untouched inferred one
with no history. Reconciliation rejects moving ticks out of their assigned explicit
sessions.

## What went wrong the first time

The original feature kept a parallel **`inferred_sessions`** table with
`boardsesh_ticks.inferred_session_id` alongside `session_id`. Everything below follows
from that one choice:

- The feed `UNION ALL`'d a materialized table against a live tick aggregate, with
  `ORDER BY … OFFSET/LIMIT` above the union — so both arms had to be fully materialized
  and sorted on every public request.
- `total_attempts` meant different things per arm (a plain count on one side, weighted
  `attempt_count` arithmetic on the other) yet shared one feed column.
- Four batch enrichers keyed on `COALESCE(session_id, inferred_session_id)` in a
  `WHERE`, which is not sargable — each seq-scanned the tick table, four per feed page.
- `sessionDetail` probed one table, then the other, then branched every field.
- Two duplicate builders (backend job + a web copy for a Vercel cron) had to keep a
  UUIDv5 namespace constant in sync by hand.

Session ids were `uuidv5(userId + ':' + firstTickTimestamp)`, so a back-dated tick that
became the new earliest climb re-keyed the session and orphaned its votes and comments.
Assignment compared each new tick against only the user's *most recent* tick, so a
back-dated tick more than 4 h from that one minted a fresh session even when it sat
squarely inside an existing session's span.

**The stated reason for removal was a misdiagnosis.** #2663 cited "SQL errors around the
mixed inferred/explicit session query path". Commit `665af9408`, two months later,
identified those errors as Postgres parallel-query shared-memory exhaustion (pgCode
`53100`) from an unbounded parallel hash aggregate — not specific to the inferred branch,
and fixed by `withSerialPlan`, which still guards the feed query today. Error masking had
stripped the SQL text, so every database failure looked like one anonymous issue.

Keep `withSerialPlan` around the feed query. It is the real fix, and it is easy to drop
by accident while editing that CTE chain.

## Related

- `packages/shared/session-inference/` — the algorithm and its tests
- `packages/db/src/queries/sessions/inferred/` — `reconcileInferredSessions`, the window loader, the privacy intersection and `reconcileImportedTicks` for importers
- `packages/db/src/schema/app/sessions.ts` — `sessionOriginEnum`, `anchor_tick_id`
- `packages/backend/src/graphql/resolvers/social/session-feed.ts` — the read path
- `docs/data/inferred-sessions-backfill.md` — the manual backfill and its recovery steps
- [Logbook sessions](../product/logbook-sessions.md) — session ids and per-page summaries on the ascent feeds
