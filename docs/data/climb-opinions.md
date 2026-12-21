# Migrating climb opinions

Each climber can have one star rating and one grade per board type, canonical climb and angle. The latest eligible climb date wins for each field independently. Blank history carries no decision. The order on equal timestamps is native first, then descending tick UUID. Attempts participate immediately. A withdrawal carries a timestamp and a null opinion. The backfill leaves ticks, provider identifiers, comments, raw grade IDs and manufacturer grades intact.

## Before rollout

Apply the additive schema, including the per-field Kilter source IDs, lookup indexes and metadata check flag, and deploy the grade publication guard, tick mutations and all import workers with `BOARDSESH_CLIMB_OPINIONS` unset. Keep new reads off. The cursor index for offline pulls uses `board_climb_ratings (user_id, updated_at, id)`. Building this and the two provider lookup indexes in a transaction pauses existing Kilter writes. Schedule this migration before loading history. Measure the lock duration on a comparable copy first. If the pause is too long, hold deployment and follow the [concurrent index procedure](../operations/db-migrations.md#indexes-on-a-large-write-hot-table) including the matching migration adjustment.

Use the commands below from `packages/db` against an explicitly selected database. Rehearse on a scratch copy. Keep production analysis on the approved read-only replica. The prepare and apply commands are release operations for the authorized write target.

1. Preview the migration with `vp exec tsx scripts/backfill-climb-opinions.ts --dry-run`. This is also the default. It writes no opinions, publication marker or cursor.
2. Drain legacy tick and import writers. Immediately before switching them to dual writes, run `vp exec tsx scripts/backfill-climb-opinions.ts --prepare`. It stores the database time in the [grade publication marker](boardsesh-grade.md#keeping-the-published-estimate-independent-during-8719). Later repeats can carry prefilled values, so only ticks created and last modified by this cutoff enter the backfill. Rerunning preparation keeps the original cutoff.
3. Configure writers with `BOARDSESH_CLIMB_OPINIONS=write`. Verify every instance understands clears, source dates and last-tick deletion before starting the history job. Hold edits, moves, deletes and imports of historical ticks until this first pass finishes. New ticks can proceed.
4. Run `BOARDSESH_CLIMB_OPINIONS=write vp exec tsx scripts/backfill-climb-opinions.ts --apply`. It rechecks the publication guard before processing accounts. Each transaction locks up to 25 accounts in order. Adjust `--batch-size` from 1 to 100 for load. Newer live edits and withdrawals survive each upsert.
5. Resume historical edits and imports. Preview from the start again. Expect zero changes on unchanged input. Confirm the counts, rebuild public aggregates separately and verify sync before enabling `read`. To roll back public reads, return to `write`. Keep the additive columns, publication marker and writes in place.

## Counts and recovery

`historicalStars` and `historicalGrades` count distinct eligible climber and climb keys per field. `projectedStars` and `projectedGrades` count the resulting active votes on those keys after merging stored opinions. A newer cleared field can reduce the projected count. A live opinion on the other field can increase it. `changes` counts keys inserted or updated, once even if both fields changed. Standalone provider rows already migrated need no further historical candidate.

After interruption, append `--resume` to the apply command on the same machine and database. The last committed account cursor lives in the private, ignored `.boardsesh` directory. Never share it. Resumed counts cover the remaining accounts only. If the cursor is missing, restart without `--resume`. Replaying a committed batch is safe. Investigate unexpected counts or sync failures before turning on reads.

## Source dates

Kilter sync treats logs and ratings as separate records. When an upstream log moves away from the last tick at an angle, withdraw the fields supplied by ticks. Keep independently supplied Kilter stars and grades until their rating changes, moves or is removed. A climber who explicitly deletes their last tick in Boardsesh withdraws both votes. When removing one supplier promotes a replacement, release its retired alias link in the same transaction so the old row cannot be pushed back.

- Native, Aurora and JSON ticks use the original UTC climb date. Later note edits and ingestion times do not change the order. Future source dates are ineligible. Imported ticks remain in history. A native offline move dates the withdrawal and the new opinion at the same decision time, capped at server time.
- Existing active Kilter ratings use the upstream `created_at` stored in UTC. The old writer parsed source dates through JavaScript to millisecond precision. Missing dates defaulted to the database insertion time. Reject equal insertion and update timestamps, sub-millisecond database defaults, detached records and unmapped raw grade IDs. The old schema cannot distinguish a default that landed exactly on a millisecond and was subsequently updated. A grade copied from the provider rating to a synchronized send does not create a later vote. Track the Kilter record for each field independently so removing one record preserves the other vote.
- MoonBoard has calendar-day precision, so comparisons use midnight UTC. CSV grades identify catalogue problems. For imported v5 tick IDs, a personal grade requires a matching receipt and the deterministic connected logbook UUID. Stars remain eligible. A connected receipt on a native v4 tick preserves its personal grade and exact climb time.

## Public stats and rollback

1. On a writable rehearsal copy run `BOARDSESH_CLIMB_OPINIONS=read vp exec tsx scripts/rebuild-opinion-stats.ts` from `packages/db`. The preview runs the actual recompute and rolls back every batch. PostgreSQL sequences can advance. Keep the aggregate report private.
2. Check grade shifts, missing grades and stars by board and angle. Investigate any changed send totals or manufacturer grades. The apply path rejects a batch with either change.
3. With writers quiescent for cutover, use the same command with `--apply` on the approved target. Each transaction covers up to 500 keys. Restart from the beginning after interruption. Enable `read` across the backend and workers together, resume writers and confirm both personal and public reads.
4. To roll back, switch to `write` and rerun the rebuild with `BOARDSESH_CLIMB_OPINIONS=write`. Keep the model publication hold. Existing votes and withdrawal timestamps stay available to resume the rollout.

A first spray send needs a grade only when the angle has no prior send, active grade, seed or approved community grade. This also applies when converting an attempt or moving a send. A climber may withdraw an existing suggestion when logging a first send on an already graded project. The check uses the grade before a withdrawal and verifies any newly submitted grade after merging it. Historical stars come from the tick or its synced provider rating. Later native votes only appear as current opinions.

The inline refresh reads current votes immediately. Pending keys travel with the tick transaction so the hourly repair can recover missed updates, including withdrawals. A manufacturer aggregate already includes imported stars. Only native ratings enter its local component. Boardsesh-owned climbs use one vote per climber across all sources. Only successful ticks affect send counts and first ascents.
