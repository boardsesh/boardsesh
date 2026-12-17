# Migrating climb opinions

Each climber can have one star rating and one grade per board type, canonical climb and angle. The latest eligible climb date wins for each field independently. Blank history carries no decision. The order on equal timestamps is native first, then descending tick UUID. Attempts participate immediately. A withdrawal carries a timestamp and a null opinion. The backfill leaves ticks, provider identifiers, comments, raw grade IDs and manufacturer grades intact.

## Before rollout

Apply the additive schema, including the per-field Kilter source IDs, lookup indexes and metadata check flag, and deploy the grade publication guard, tick mutations and all import workers with `BOARDSESH_CLIMB_OPINIONS` unset. Keep new reads off. The cursor index for offline pulls uses `board_climb_ratings (user_id, updated_at, id)`. Building this and the two provider lookup indexes in a transaction pauses existing Kilter writes. Schedule this migration before loading history. Measure the lock duration on a comparable copy first. If the pause is too long, hold deployment and follow the [concurrent index procedure](../operations/db-migrations.md#indexes-on-a-large-write-hot-table) including the matching migration adjustment.

Use the commands below from `packages/db` against an explicitly selected database. Rehearse on a scratch copy. Keep production analysis on the approved read-only replica. The prepare and apply commands are release operations for the authorized write target.

1. Preview the migration with `vp exec tsx scripts/backfill-climb-opinions.ts --dry-run`. This is also the default. It writes no opinions, publication marker or cursor.
2. Verify the guarded batch worker has published successfully in the last 36 hours. Pause incoming tick writes and import jobs on Railway and homelab, wait for in-flight work to finish and confirm no legacy writer remains. Run `vp exec tsx scripts/backfill-climb-opinions.ts --prepare`. The [grade publication marker](boardsesh-grade.md#keeping-the-published-estimate-independent-during-8719) preserves the first cutoff on repeat runs. A CLI publication cannot substitute for the worker. During the hold, never roll back to an unguarded worker or run a manual refresh from an earlier revision.
3. Configure writers with `BOARDSESH_CLIMB_OPINIONS=write`. Verify every instance understands clears, source dates and last-tick deletion before starting the history job. Hold edits, moves, deletes and imports of historical ticks until this first pass finishes. New ticks can proceed.
4. Run `BOARDSESH_CLIMB_OPINIONS=write vp exec tsx scripts/backfill-climb-opinions.ts --apply`. It rechecks the publication guard before processing accounts. Each transaction locks up to 25 accounts in order by default, grouping up to 200 ticks or processing one larger account alone. Set `--batch-size` from 1 to 100 and `--pause-ms` to control load. The default pause is 100 ms. Statement and lock timeouts are 5 seconds and 1 second respectively. Monitor replica lag throughout. Newer live edits and withdrawals survive each upsert.
5. Resume historical edits and imports. Preview from the start again. Expect zero changes on unchanged input. Confirm the counts and verify sync before the public stats cutover below. To roll back public reads, return to `write`. Keep the additive columns, publication marker and writes in place.

## Counts and recovery

`historicalStars` and `historicalGrades` count distinct eligible climber and climb keys per field. `projectedStars` and `projectedGrades` count the resulting active votes on those keys after merging stored opinions. A newer cleared field can reduce the projected count. A live opinion on the other field can increase it. `changes` counts keys inserted or updated, once even if both fields changed. Standalone provider rows already migrated need no further historical candidate.

The first pass admits ticks created by the cutoff, even when a note or inferred session changed later. It records progress in the same transaction as the votes. Subsequent runs exclude post-cutoff edits on processed accounts to avoid recasting prefilled values. Review `excludedUpdates`, `excludedCatalogueGrades` and `excludedKilterCopies` for those exclusions.

After interruption, append `--resume` to the apply command on the same machine and database. The private cursor under `.boardsesh` may lag the committed database checkpoint. A cursor ahead of that checkpoint is rejected. Never share it. Resumed counts cover the remaining accounts only. If the cursor is missing, restart without `--resume`. Replaying a committed batch is safe. Investigate unexpected counts or sync failures before turning on reads.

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

1. Preview on a writable rehearsal copy from `packages/db` with `BOARDSESH_CLIMB_OPINIONS=read vp exec tsx scripts/rebuild-opinion-stats.ts`. Each transaction compares fresh tick and opinion calculations from the same starting rows. The preview rolls back both calculations. PostgreSQL sequences can advance. Keep the report private.
2. Check grade and star differences by board and angle. These compare calculation modes, so repeating the run can report the same differences. `staleSends` counts previously stale stored totals that the rebuild repairs. Investigate any nonzero `changedSends` or `manufacturerChanges`. Applying rejects a batch with either change.
3. Switch the backend and all workers to `BOARDSESH_CLIMB_OPINIONS=read`. Wait for old instances and in-flight jobs using legacy calculations to finish. Keep tick saves and sync running. Public stats can temporarily show the previous results until the rebuild reaches each key.
4. On the approved target run `BOARDSESH_CLIMB_OPINIONS=read vp exec tsx scripts/rebuild-opinion-stats.ts --apply`. Confirm both personal and public reads. The job pages by indexed rating and stats keys and retries serialization failures and deadlocks up to three times per 500-key transaction. After an interruption append `--resume` on the same machine with the same target and mode. The private checkpoint under `.boardsesh` advances after each commit. Resumed counts cover only the remaining keys. If the checkpoint is unavailable, restart without `--resume`.
5. To roll back, switch all instances to `write` and drain in-flight `read` jobs first. Start a fresh rebuild with `BOARDSESH_CLIMB_OPINIONS=write vp exec tsx scripts/rebuild-opinion-stats.ts --apply`. Keep the publication hold, votes and withdrawal timestamps.

A first spray send needs a grade only when the angle has no prior send, active grade, seed or approved community grade. This also applies when converting an attempt or moving a send. A climber may withdraw an existing suggestion when logging a first send on an already graded project. The check uses the grade before a withdrawal and verifies any newly submitted grade after merging it. Historical stars come from the tick or its synced provider rating. Later native votes only appear as current opinions.

The inline refresh reads current votes immediately. Pending keys travel with the tick transaction so the hourly repair can recover missed updates, including withdrawals. A manufacturer aggregate already includes imported stars. Only native ratings enter its local component. Boardsesh-owned climbs use one vote per climber across all sources. Only successful ticks affect send counts and first ascents.
