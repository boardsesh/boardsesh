# Migrating climb opinions

Each climber can have one star rating and one grade per board type, canonical climb and angle. The latest eligible climb date wins for each field independently. Blank history carries no decision. Native decisions win ties. Standalone Kilter ratings use the smallest provider ID on a tie. Tied ticks use the largest tick UUID, including across import batches. Attempts participate immediately. A withdrawal carries a timestamp and a null opinion. The backfill only fills missing tick stars on verified MoonBoard attempts. It preserves existing tick values, provider identifiers, comments, raw grade IDs and manufacturer grades.

## Deploying the opinion totals

For an installation already in `read` with verified history, leave tick saves and the grade publication hold in place.

1. Merge migration 0389 separately. Verify the migration job and both nullable, default-free columns on the standby before releasing any new writer. Check `board_climb_stats.boardsesh_difficulty_sum` (double precision) and `boardsesh_difficulty_count` (bigint). Even the rollback path names them.
2. Deploy the matching backend and worker images. Confirm every active writer uses the same build and mode, including one-off `db:import-aurora-unified` jobs. Keep any independently packaged MoonBoard companion pinned. Its restricted view and per-job rating permissions need separate verification before upgrading its database package.
3. Rehearse the new stats calculation on a private writable copy. Confirm the previous replay is verified and check the service health and standby lag. Use only the `rebuild` stage below. A new main revision starts the stats scan from the beginning. Verified history remains intact.

## Before rollout

**[Ship the schema first](../backend/background-workers.md#a-new-worker-image-can-start-before-the-migrator-has-run).** Merge only the generated migration, its lock guard, journal and snapshot. Keep the previous TypeScript model and existing workers running. Verify the Production migration succeeded and the standby shows `boardsesh_ticks.opinion_managed` as a non-null boolean with default false before merging the writer. Drizzle can name the column on inserts even with opinions off. The owner controller promotes worker images independently of the GitHub receiver. Merge each layer separately and keep the migration unchanged in the writer PR.

Apply the additive schema, including the per-field Kilter source IDs, lookup indexes and metadata check flag, and deploy the grade publication guard, tick mutations and all import workers with `BOARDSESH_CLIMB_OPINIONS` unset. Keep new reads off. The cursor index for offline pulls uses `board_climb_ratings (user_id, updated_at, id)`. Building this and the two provider lookup indexes in a transaction pauses existing Kilter writes. Schedule this migration before loading history. Measure the lock duration on a comparable copy first. If the pause is too long, hold deployment and follow the [concurrent index procedure](../operations/db-migrations.md#indexes-on-a-large-write-hot-table) including the matching migration adjustment.

Also deploy the `boardsesh_ticks.opinion_managed` migration and the matching native writer everywhere before enabling writes. Check the migration and both Railway images, all backend replicas, the deployed worker digest and all four roles. Keep at least one compatible recovery image. Wait for a successful guarded batch grade publication in the past 36 hours. A manual refresh cannot supply that proof. During the hold, use only guarded versions of the worker and CLI.

Rehearse the history pass and stats comparison on a private writable copy. Use `vp exec tsx scripts/backfill-climb-opinions.ts --dry-run` from `packages/db` to inspect projected counts. Production analysis belongs on the approved read-only replica. Keep reports, identifiers and checkpoints private.

## Live cutover

Keep tick saves and edits available throughout. [Legacy grade publication](boardsesh-grade.md#keeping-the-published-estimate-independent-during-8719) stays on hold across the rollout. Imports may briefly queue during worker replacement. Dispatch [Climb opinion rollout](../../.github/workflows/climb-opinion-rollout.yml) manually on protected `main`. Enter the full reviewed current SHA and the matching confirmation below. The Production job checks the runtime login, direct endpoint, schema and indexes. The runtime `DATABASE_URL` must match `DATABASE_DIRECT_ENDPOINT`. Never substitute a migrator URL.

The confirmations attest to checks outside GitHub. The workflow cannot change or inspect the running service modes. Complete each stage before starting the next. Never queue a later stage, overlap a deployment with a stage, or start a second CLI job.

1. **Freeze grades.** After the deployment checks above, dispatch `hold` with `guarded-workers-deployed`. Verify the job succeeds. The publication marker exists, but there is no history cutoff yet.
2. **Enable writes.** Set `BOARDSESH_CLIMB_OPINIONS=write` on the import workers first. Verify the new mode and drain old provider jobs, including Kilter. Then roll all Railway instances to `write`. Verify the running replicas and let old in-flight requests finish. Leave public reads on the previous calculation.
3. **Load history.** Dispatch `backfill` with `all-writers-in-write`. This fixes the cutoff once, loads history and repeats the full pass. Require a successful replay with no further changes or restored attempts. Check sync and sample a repeat tick at two angles. Complete the [stats rehearsal](#public-stats-and-rollback) before enabling reads.
4. **Publish stats.** Switch every worker and Railway instance to `read`. Verify the running modes and drain old calculations. Dispatch `rebuild` with `rehearsal-passed-all-in-read`. Confirm personal ratings, project grades, sends and public stats.
5. **Roll back reads if needed.** Return every instance to `write`, verify and drain `read` jobs, then dispatch `rollback` with `all-back-in-write`. Leave the hold, votes and withdrawal timestamps in place. The replacement grade model has its own validation and release.

Worker modes require a reviewed inventory change and a verified deployment on both hosts. Wait for the deployment controller to accept the configuration, then use a newer qualifying worker image built on a push to `main`. A same-image poll or manual image build cannot apply the change. Check all four roles, including batch and maintenance. An automatic image recovery retains the new inventory mode. Stop if a host or replica reports a different mode.

### Brief worker downtime

Keep the existing workers running while waiting for builds, approvals and database migrations. A worker stop cannot replace verification of the schema before the writer merges. Once the compatible release is ready, allow a brief stop during the mode change. Let active imports finish where possible. Keep Railway serving ticks. A worker shutdown can take 120 seconds. The batch worker has taken over six minutes to start cold, so avoid an extra full-fleet restart.

Verify the expected digest, opinion mode and `WORKER_PAUSED=false` on every role. Paused workers can report healthy. Check that imports resume and investigate interrupted jobs before advancing. If startup fails, stop the rollout and recover compatible workers in the intended mode. Run both history passes and the stats rebuild with workers online.

### What can change during the two passes

The new native writer marks inserts and angle moves as managed. The backfill skips these ticks, so a stale prefill never becomes a vote from that copy. It still includes eligible saves by old writers during the switch. A note-only edit keeps a legacy tick eligible. A newer decision or withdrawal wins independently for each field.

An edit, move, deletion or import before an account's first pass can still replace its only historical copy. This includes legacy MoonBoard attempt stars held only in a separate rating. Replaying cannot recover a value that no longer exists. This is the tradeoff for keeping writes available. Monitor tick errors, latency and replica lag. Stop the job if saves degrade. Recheck deployment state before retrying.

Each history transaction takes up to 25 accounts and about 200 ticks, or one larger account. It tries the account locks together and yields to a busy writer. A transient lock, serialization failure or deadlock gets up to three retries.

Each history batch sets its local query limits and takes the account locks in one statement. The next statement reads a fresh snapshot, resolves each distinct climb once and compares candidates with the stored votes for those accounts. Only missing or changed votes reach the insert, which checks the decision clocks again on conflict. The final statement records progress in the same transaction. Large imports can outpace PostgreSQL statistics, so the query pairs ticks and votes in batches to avoid repeatedly scanning the same logbook. The four-second transaction limit still applies.

The protected workflow waits one second after each committed history, replay, rebuild or rollback batch, outside the transaction. Each live rebuild batch scans at most 2,500 stats rows and 250 distinct opinion keys in index order. It selects at most 250 keys for repair. It includes every opinion key, previous contributions, derived grades, spray walls and rows whose stars differ from the manufacturer. A clean stretch still checkpoints its boundary. Rollback keeps the 250-key full comparison. The job stops before more writes if page planning or the total batch work, including retries and commit, takes at least five seconds. A slow commit can still have succeeded. PostgreSQL limits lock waits to one second and statements to five seconds. The four-second transaction limit leaves headroom for a live tick waiting up to five seconds on the same account lock. The runner exits after 90 seconds without a new query if the connection stalls. Check tick saves, replica lag and the committed marker before resuming.

Allow for the pauses in each 300-minute job. For example, the pauses for one million clean catalogue rows take about seven minutes. A dense rebuild or rollback of one million keys requires about 67 minutes of pauses. Check the rehearsal timings and allow time for setup, queries and retries before switching modes.

### Resume an interrupted stage

Never use GitHub's re-run button. Check the failure and service health before a fresh dispatch. Reconfirm the required modes and current reviewed commit. Keep identifiers and checkpoint contents private.

- A fresh `backfill` uses the existing cutoff and committed first-pass progress. During verification, each clean batch saves the last account in the same transaction as its checks. A fresh dispatch continues after that account. A repair commits, clears verification progress and stops. Investigate, then dispatch `backfill` in `write` to verify from the beginning. Only a clean pass through the final page enables reads. A verified backfill is a no-op.
- During `rebuild` and `rollback`, each batch saves the last board, climb and angle only after the send and manufacturer comparisons pass. The update and checkpoint commit together. A failed comparison rolls back the batch and requires investigation.
- First-pass progress survives a new commit. Replay, rebuild and rollback checkpoints belong to one stage, cutoff and GitHub commit. Even an unrelated merge to `main` restarts that pass because a fresh dispatch requires the current commit. Finishing a pass clears its cursor. Earlier releases left no resumable verification or stats cursor, so the first run after upgrading starts those passes from the beginning. Never edit the marker to advance a job.
- Keep service modes stable throughout an interrupted stats pass. If a mode changed and changed back, complete the opposite repair before switching back or restart on a new reviewed commit. The rehearsal CLIs refuse to apply over a live checkpoint.

## Counts and recovery

`restoredMoonAttempts` counts the blank historical ticks that would receive stars in a dry run or did receive them during apply. Older MoonBoard imports kept these stars separately. A rating must match one imported attempt for that climber, canonical climb, angle and day, and the import receipt must prove the attempt’s identity. Existing stars, claimed ticks and ambiguous matches stay untouched. Receipts survive edits and deletions. If another receipt on the same climb has a later or missing change record, the backfill cannot rule out a status, date or angle change. It skips that historical copy. A receipt with a missing tick no longer identifies a climb, so the backfill skips historical copies for that climber. These safeguards do not exclude the independent rating from the current vote. Only the surviving legacy rating can be recovered. The matched tick UUID breaks same-day ties. Restoring the tick advances its sync timestamp even when a newer vote wins. Committed accounts skip this step on replay, including ratings under retired climb IDs.

`historicalStars` and `historicalGrades` count distinct eligible climber and climb keys per field. `projectedStars` and `projectedGrades` count the resulting active votes on those keys after merging stored opinions. A newer cleared field can reduce the projected count. A live opinion on the other field can increase it. `changes` counts keys inserted or updated, once even if both fields changed. Standalone provider rows already migrated need no further historical candidate.

The first pass admits ticks created by the cutoff, even when a note or inferred session changed later. It records progress in the same transaction as the votes. Subsequent runs exclude post-cutoff edits on processed accounts to avoid recasting prefilled values. Review `excludedUpdates`, `excludedCatalogueGrades` and `excludedKilterCopies` for those exclusions.

For a private rehearsal without a rolling deployment, `vp exec tsx scripts/backfill-climb-opinions.ts --prepare` combines the hold and cutoff. It requires the same worker proof. Do not mix this path with the live workflow. Run `BOARDSESH_CLIMB_OPINIONS=write vp exec tsx scripts/backfill-climb-opinions.ts --apply` twice and check the second run for repairs. For the local CLI only, append `--resume` after an interruption on the same machine and database. The private cursor under `.boardsesh` may lag the committed database checkpoint. A cursor ahead of that checkpoint is rejected. Never share it. Resumed counts cover the remaining accounts only. If the cursor is missing, restart without `--resume`. Replaying a committed batch is safe. Investigate unexpected counts or sync failures before turning on reads.

## Edits and deletion

Editing the angle refreshes only the untouched fields. An angle correction never transfers an untouched opinion from a different angle, even if the moved tick still shows it as history. Explicit changes apply only at the destination. Refresh the literal tick key and the canonical key so both send counts and opinions stay current.

Deleting or moving the last tick in Boardsesh withdraws both current votes for that angle, including an imported vote. An undated removal retains the last decision time on each field. This prevents a duplicate from restoring a withdrawn vote while admitting a later decision delivered out of order. Explicit clears carry their own decision time. A standalone provider rating with no tick is eligible until a withdrawal or a provider removal.

## Source dates

Kilter sync treats logs and ratings as separate records. When an upstream log moves away from the last tick at an angle, withdraw the fields supplied by ticks. Keep independently supplied Kilter stars and grades until their rating changes, moves or is removed. A climber who explicitly deletes their last tick in Boardsesh withdraws both votes. When removing one supplier promotes a replacement, release its retired alias link in the same transaction so the old row cannot be pushed back.

- Native, Aurora and JSON ticks use the original UTC climb date. Later note edits and ingestion times do not change the order. Future source dates are ineligible. Imported ticks remain in history. A native offline move dates the withdrawal and the new opinion at the same decision time, capped at server time.
- Existing active Kilter ratings use the upstream `created_at` stored in UTC. The old writer parsed source dates through JavaScript to millisecond precision. Missing dates defaulted to the database insertion time. Reject equal insertion and update timestamps, sub-millisecond database defaults, detached records and unmapped raw grade IDs. The old schema cannot distinguish a default that landed exactly on a millisecond and was subsequently updated. A grade copied from the provider rating to a synchronized send does not create a later vote. Track the Kilter record for each field independently so removing one record preserves the other vote.
- MoonBoard has calendar-day precision, so comparisons use midnight UTC. This includes pre-cutover standalone attempt stars stored with a neutral noon timestamp by #8717. The latest verified opinion wins across sources. A same-day native decision takes precedence. CSV grades identify catalogue problems. For imported v5 tick IDs, a personal grade requires a matching receipt and the deterministic connected logbook UUID. Stars remain eligible. A connected receipt on a native v4 tick preserves its personal grade and exact climb time.

## Public stats and rollback

Before deploying the personal filter migration to a busy database, [prebuild its index concurrently](../operations/db-migrations.md#indexes-on-a-large-write-hot-table) on the approved target outside a transaction. Check `pg_index.indisvalid` and the index definition before the migration runs. The migration skips an existing index of that name. This lets personal grade, rated-only and minimum-star searches look up just one climber, board and angle.

```sql
CREATE INDEX CONCURRENTLY board_climb_ratings_personal_idx
  ON board_climb_ratings (user_id, board_type, angle, climb_uuid);
```

1. Preview on a writable rehearsal copy from `packages/db` with `BOARDSESH_CLIMB_OPINIONS=read vp exec tsx scripts/rebuild-opinion-stats.ts`. Each transaction compares fresh tick and opinion calculations from the same starting rows. In read mode it also verifies that the smaller repair matches the full opinion calculation for both averages, displayed grade, provenance and all four totals. The preview rolls back all calculations. PostgreSQL sequences can advance. Keep the report private.
2. Check grade and star differences by board and angle. These compare calculation modes, so repeating the run can report the same differences. `staleSends` counts previously stale stored totals that the full calculation would repair. Live rebuild leaves existing send counts and first ascents unchanged. It uses the full calculation only to seed missing stats for a real climb with a send or active native opinion. Investigate any nonzero `changedSends` or `manufacturerChanges`. Applying rejects a batch with either change.
3. In production use the [live cutover](#live-cutover) workflow. A batch with a changed send count or manufacturer grade rolls back. Stats can briefly show older results while the rebuild runs. The local rehearsal CLI defaults to 500 keys per batch. On a rehearsal copy only, append `--apply` to commit, or use `write` with `--apply` to rehearse rollback. The CLI supports `--resume` on the same machine, target and mode after an interruption.

A first spray send needs a grade only when the angle has no prior send, active grade, seed or approved community grade. This also applies when converting an attempt or moving a send. A climber may withdraw an existing suggestion when logging a first send on an already graded project. The check uses the grade before a withdrawal and verifies any newly submitted grade after merging it. Historical stars come from the tick or its synced provider rating. Later native votes only appear as current opinions.

The inline refresh reads current votes immediately. Pending keys travel with the tick transaction so the hourly repair can recover missed updates, including withdrawals. Only successful ticks affect send counts and first ascents.

Each field counts only active native decisions, including attempts. Imported decisions remain available in personal history and can win a field without entering either public total. The two sums and counts on `board_climb_stats` are independent. An empty field has null totals. The public star rating uses 70% of the native mean and 30% of the manufacturer average, independent of ascents. With only one source, it uses that source alone. With neither, it stays empty. A legacy zero-star manufacturer value means unrated. Public rating counts include one input for a known manufacturer average.

Manufacturer grades remain authoritative where supplied. Existing grade rules still apply on Boardsesh-owned climbs and eligible ungraded angles. A separate combined grade is deferred to [#9037](https://github.com/boardsesh/boardsesh/issues/9037). Rolling back to `write` restores the legacy tick inputs and clears native difficulty totals. The fixed star weights still apply.

## Repairing independent imports

The pinned MoonBoard companion imports connected logbooks and the daily catalogue under restricted logins. Keep those logins scoped. The backend runs the exclusive `moonboard-opinion-repair` queue every five minutes in `read` mode after history verification. It skips a live rollout checkpoint.

- Personal recovery accepts post-cutoff connected receipts only. Match the user, the live tick and the UUID derived from the original account and entry. Skip claimed ticks, missing or moved ticks, content edits, CSV catalogue grades and dates beyond the latest possible local day at receipt (UTC+14). An intervening note edit can also make a tick ineligible because the edit timestamp covers all content.
- Compare each field at midnight UTC. A native same-day decision or withdrawal wins. Between imports the larger supplier UUID wins a tie. Redelivery cannot undo a correction from the same supplier. A separately stored attempt star keeps its source day without inventing a supplier.
- Walk up to 2,000 receipt UUIDs per run. The private cursor wraps so late commits and busy accounts get another turn. Recheck each account under its tick lock. Limit writes to 200 keys per transaction, with a four-second statement timeout. No tick history is rewritten.
- Recheck public stars and totals independently for MoonBoard and for manufacturer imports mapped to Boardsesh-owned Kilter climbs. An imported decision can displace a native decision without joining the public totals. The refresh protects manufacturer grades, send counts and first ascents.
- Check the aggregate repair counts and repeat the standby comparison after the next catalogue run. A successful retry should write nothing when no inputs changed. Never log receipt identifiers or use a full historical backfill to repair new imports.

### Standalone MoonBoard attempt stars

The pinned companion stores rated attempts separately and compares row creation dates. The database guard checks its writes against the star decision while holding the row lock. It requires a receipt from the same transaction and an attempt at the same climb, angle, day and account. A matched competition attempt can keep its original tick origin. The stars remain imported. The guard preserves the grade, row creation date, newer stars and explicit withdrawals. It grants no access and leaves native writes alone.

Use midnight UTC for ordinary source days. If the source day has begun in UTC+14 but has yet to reach UTC, use that day's earliest possible start (10 am UTC on the preceding date). This keeps consecutive imported days in order without placing a decision in the future. A later native edit or withdrawal still wins. Reject days beyond that window.

The old client's conflict filter skips rows created on or after the supplied noon. For these rows the guard checks the same restricted view and saves eligible stars directly. The companion can count those saves as already rated. Check the stored opinions when reconciling its totals. Retire the guard after every companion writes and compares independent decision times itself.
