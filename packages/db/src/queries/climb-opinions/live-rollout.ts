import { and, eq, sql } from 'drizzle-orm';
import type { JobDatabase } from '../../jobs/types';
import { boardSharedSyncs } from '../../schema/boards/unified';
import {
  CLIMB_OPINION_BASELINE,
  holdGradePublication,
  opinionBaseline,
  RolloutError,
  sealOpinionHistory,
} from '../climb-opinion-rollout';
import { rebuildOpinionStats } from '../climb-stats/opinion-rebuild';
import { backfillClimbOpinions } from './backfill';
import { createLiveOpinionPace } from './live-pace';

export type OpinionStage = 'hold' | 'backfill' | 'rebuild' | 'rollback';

export function opinionStage(input: string | undefined): OpinionStage {
  switch (input) {
    case 'hold':
    case 'backfill':
    case 'rebuild':
    case 'rollback':
      return input;
    default:
      throw new RolloutError('Unknown opinion rollout stage.');
  }
}

/** This command runs in a dedicated process. Service modes are confirmed separately by the operator. */
export async function runOpinionStage(db: JobDatabase, stage: OpinionStage, log: (message: string) => void) {
  if (stage === 'hold') {
    await holdGradePublication(db);
    log('Grade publication is on hold. History remains open during the writer transition.');
    return;
  }
  const marker = await opinionBaseline(db);
  const verified =
    marker?.metadata?.liveCutover === true &&
    marker.metadata.historyLoaded === true &&
    marker.metadata.historyVerified === true &&
    Boolean(marker.cutoff);

  if (stage === 'backfill') {
    if (verified) {
      log('Both history passes already completed.');
      return;
    }
    if (process.env.BOARDSESH_CLIMB_OPINIONS !== 'write') {
      throw new RolloutError('Backfill requires write mode.');
    }
    await sealOpinionHistory(db);
    const options = { apply: true, livePace: createLiveOpinionPace(log) };
    if (marker?.metadata?.historyLoaded !== true) {
      log('History cutoff sealed. Applying history.');
      const throughUser = marker?.metadata?.throughUser;
      await backfillClimbOpinions(db, {
        ...options,
        afterUserId: typeof throughUser === 'string' ? throughUser : undefined,
      });
      options.livePace.check();
    }
    log('Replaying history from the beginning.');
    const replay = await backfillClimbOpinions(db, options);
    options.livePace.check();
    if (replay.changes || replay.restoredMoonAttempts) {
      throw new RolloutError('Replay made additional repairs. Check sync and repeat backfill before enabling reads.');
    }
    const updated = await db
      .update(boardSharedSyncs)
      .set({ metadata: sql`metadata || '{"historyVerified":true}'::jsonb` })
      .where(
        and(
          eq(boardSharedSyncs.boardType, CLIMB_OPINION_BASELINE.boardType),
          eq(boardSharedSyncs.tableName, CLIMB_OPINION_BASELINE.tableName),
          sql`metadata @> '{"liveCutover":true,"historyLoaded":true}'::jsonb`,
        ),
      )
      .returning({ name: boardSharedSyncs.tableName });
    if (updated.length !== 1) {
      throw new RolloutError('History verification checkpoint missing.');
    }
    log('Replay found no further repairs. Verify sync and rehearse the stats comparison before enabling reads.');
    return;
  }

  if (!verified) {
    throw new RolloutError('Complete both history passes before changing public stats.');
  }
  if (process.env.BOARDSESH_CLIMB_OPINIONS !== (stage === 'rebuild' ? 'read' : 'write')) {
    throw new RolloutError('Stats mode does not match the selected stage.');
  }
  await rebuildOpinionStats(db, true, { livePace: createLiveOpinionPace(log) });
  log('Stats rebuild complete. Check personal and public reads.');
}
