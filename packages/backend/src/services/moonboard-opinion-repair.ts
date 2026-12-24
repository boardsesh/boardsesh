import type { PgBoss } from 'pg-boss';
import { MOONBOARD_OPINION_REPAIR_QUEUE } from '@boardsesh/db/job-queue-schema';
import { climbOpinionReadsEnabled, repairMoonBoardOpinions } from '@boardsesh/db/queries';
import { db } from '../db/client';
import { logger } from '../utils/logger';
import { jobQueueErrorDiagnostics } from './job-queue-errors';

/**
 * The independent importer can finish on any replica's watch. The owner-created
 * exclusive queue lets one backend reconcile each batch, including after a restart.
 */
export async function startMoonBoardOpinionRepair(boss: PgBoss): Promise<void> {
  if (!climbOpinionReadsEnabled()) {
    return;
  }
  await boss.schedule(MOONBOARD_OPINION_REPAIR_QUEUE, '*/5 * * * *', null, { tz: 'UTC' });
  await boss.work(MOONBOARD_OPINION_REPAIR_QUEUE, async () => {
    if (!climbOpinionReadsEnabled()) {
      return;
    }
    try {
      const { changedOpinions, repairedStats } = await repairMoonBoardOpinions(db);
      if (changedOpinions || repairedStats) {
        logger.info('[MoonBoardOpinions] Repaired', { changedOpinions, repairedStats });
      }
    } catch (error) {
      // pg-boss persists thrown errors. Keep query parameters out of job history.
      logger.error('[MoonBoardOpinions] Repair failed', jobQueueErrorDiagnostics(error));
      throw new Error('MoonBoard opinion repair failed');
    }
  });
}
