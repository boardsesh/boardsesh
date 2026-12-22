import { and, eq, sql } from 'drizzle-orm';
import type { JobDatabase } from '../../jobs/types';
import { boardSharedSyncs } from '../../schema/boards/unified';
import {
  CLIMB_OPINION_BASELINE,
  climbOpinionWritesEnabled,
  opinionBaseline,
  RolloutError,
} from '../climb-opinion-rollout';

const baseline = and(
  eq(boardSharedSyncs.boardType, CLIMB_OPINION_BASELINE.boardType),
  eq(boardSharedSyncs.tableName, CLIMB_OPINION_BASELINE.tableName),
);

// Advance in the same commit as the votes. The private file can lag a commit,
// but cannot skip an unprocessed account or make an edited tick eligible again.
export async function advanceHistory(tx: JobDatabase, throughUser?: string) {
  await tx
    .update(boardSharedSyncs)
    .set({
      metadata:
        throughUser === undefined
          ? sql`(coalesce(metadata, '{}'::jsonb) - 'throughUser') || '{"historyLoaded":true}'::jsonb`
          : sql`coalesce(metadata, '{}'::jsonb) || jsonb_build_object('throughUser', ${throughUser}::text)`,
    })
    .where(
      and(
        baseline,
        sql`metadata->>'historyLoaded' IS DISTINCT FROM 'true'`,
        throughUser === undefined
          ? undefined
          : sql`(metadata->>'throughUser' IS NULL OR metadata->>'throughUser' < ${throughUser})`,
      ),
    );
}

export async function checkHistoryStart(db: JobDatabase, replay: boolean, afterUserId?: string) {
  if (!climbOpinionWritesEnabled()) {
    throw new Error('Deploy and enable all opinion writers before applying.');
  }
  const marker = await opinionBaseline(db);
  if (!replay && marker?.metadata?.liveProgress !== undefined) {
    throw new RolloutError('Resume the protected checkpoint through the live rollout workflow.');
  }
  if (!marker?.cutoff) {
    throw new RolloutError('Seal the live cutoff or run --prepare before applying history.');
  }
  if (afterUserId !== undefined) {
    const [safe] = await db
      .select({ id: boardSharedSyncs.tableName })
      .from(boardSharedSyncs)
      .where(and(baseline, sql`(metadata->>'historyLoaded' = 'true' OR metadata->>'throughUser' >= ${afterUserId})`));
    if (!safe) {
      throw new RolloutError('Checkpoint ahead of committed history. Restart without --resume.');
    }
  }
}
