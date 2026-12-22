import { and, eq, sql } from 'drizzle-orm';
import type { JobDatabase } from '../../jobs/types';
import { boardSharedSyncs } from '../../schema/boards/unified';
import { CLIMB_OPINION_BASELINE, opinionBaseline, RolloutError } from '../climb-opinion-rollout';
import type { ClimbStatsKey } from '../climb-stats/stats-keys';

type Stage = 'replay' | 'rebuild' | 'rollback';
type Cursor = string | ClimbStatsKey;

export type LiveCheckpoint<Key extends Cursor> = {
  after: Key | undefined;
  save(tx: JobDatabase, previous: Key | undefined, next: Key | undefined): Promise<void>;
  finish(db: JobDatabase, previous: Key | undefined): Promise<void>;
};

function validKey(key: unknown): key is ClimbStatsKey {
  return (
    !!key &&
    typeof key === 'object' &&
    'boardType' in key &&
    typeof key.boardType === 'string' &&
    key.boardType.length > 0 &&
    'climbUuid' in key &&
    typeof key.climbUuid === 'string' &&
    key.climbUuid.length > 0 &&
    'angle' in key &&
    typeof key.angle === 'number' &&
    Number.isSafeInteger(key.angle)
  );
}

function validCursor(stage: unknown, after: unknown): after is Cursor {
  if (stage === 'replay') {
    return typeof after === 'string' && after.length > 0;
  }
  return (stage === 'rebuild' || stage === 'rollback') && validKey(after);
}

function parseProgress(raw: unknown) {
  if (raw === undefined) {
    return;
  }
  if (
    !raw ||
    typeof raw !== 'object' ||
    !('cutoff' in raw) ||
    typeof raw.cutoff !== 'string' ||
    !raw.cutoff ||
    !('revision' in raw) ||
    typeof raw.revision !== 'string' ||
    !raw.revision ||
    !('stage' in raw) ||
    !('after' in raw) ||
    !validCursor(raw.stage, raw.after)
  ) {
    throw new RolloutError('Invalid live checkpoint. Inspect the rollout marker before resuming.');
  }
  return { stage: raw.stage, revision: raw.revision, cutoff: raw.cutoff, after: raw.after };
}

export function openLiveCheckpoint(db: JobDatabase, stage: 'replay', revision: string): Promise<LiveCheckpoint<string>>;
export function openLiveCheckpoint(
  db: JobDatabase,
  stage: 'rebuild' | 'rollback',
  revision: string,
): Promise<LiveCheckpoint<ClimbStatsKey>>;
export async function openLiveCheckpoint(
  db: JobDatabase,
  stage: Stage,
  revision: string,
): Promise<LiveCheckpoint<Cursor>> {
  const marker = await opinionBaseline(db);
  const replay = stage === 'replay';
  if (
    !marker?.cutoff ||
    !revision ||
    marker.metadata?.liveCutover !== true ||
    marker.metadata.historyLoaded !== true ||
    (replay ? marker.metadata.historyVerified === true : marker.metadata.historyVerified !== true)
  ) {
    throw new RolloutError('Live checkpoint does not match the rollout phase.');
  }
  const cutoff = marker.cutoff;
  const previous = parseProgress(marker.metadata.liveProgress);
  const encode = (after?: Cursor) => (after === undefined ? null : { stage, revision, cutoff, after });

  // Compare the expected cursor inside the batch transaction. A stale attempt
  // rolls back its writes and cannot publish a clean pass or skip a batch.
  async function replace(tx: JobDatabase, expected: unknown, next: Cursor | undefined, verified = false) {
    const progress = next === undefined ? {} : { liveProgress: encode(next) };
    const patch = verified ? { historyVerified: true } : progress;
    const updated = await tx
      .update(boardSharedSyncs)
      .set({ metadata: sql`(metadata - 'liveProgress') || ${JSON.stringify(patch)}::jsonb` })
      .where(
        and(
          eq(boardSharedSyncs.boardType, CLIMB_OPINION_BASELINE.boardType),
          eq(boardSharedSyncs.tableName, CLIMB_OPINION_BASELINE.tableName),
          eq(boardSharedSyncs.lastSynchronizedAt, cutoff),
          sql`metadata @> '{"liveCutover":true,"historyLoaded":true}'::jsonb`,
          replay
            ? sql`metadata->>'historyVerified' IS DISTINCT FROM 'true'`
            : sql`metadata @> '{"historyVerified":true}'::jsonb`,
          sql`(metadata->'liveProgress') IS NOT DISTINCT FROM ${expected === null ? null : JSON.stringify(expected)}::jsonb`,
        ),
      )
      .returning({ name: boardSharedSyncs.tableName });
    if (updated.length !== 1) {
      throw new RolloutError('Live checkpoint changed. Check the active rollout before resuming.');
    }
  }

  const resume = previous?.stage === stage && previous.revision === revision && previous.cutoff === cutoff;
  if (previous && !resume) {
    // Invalidate the old mode before any work, even if the first new page fails.
    await replace(db, previous, undefined);
  }
  return {
    after: resume ? previous.after : undefined,
    save: (tx, before, next) => replace(tx, encode(before), next),
    finish: (runner, before) => replace(runner, encode(before), undefined, replay),
  };
}
