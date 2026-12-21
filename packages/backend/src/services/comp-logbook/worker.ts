import type { PgBoss } from 'pg-boss';
import { COMP_LOGBOOK_QUEUE } from '@boardsesh/db/job-queue-schema';
import { logger } from '../../utils/logger';
import type { CompLogbookJob } from './enqueue';
import { writeCompCategoryLogbook } from './writer';

/** Works the `comp-logbook-write` queue on every backend replica, one job at a time. */
export async function startCompLogbookWorker(boss: PgBoss): Promise<void> {
  await boss.work<CompLogbookJob>(COMP_LOGBOOK_QUEUE, { localConcurrency: 1, batchSize: 1 }, async (jobs) => {
    for (const job of jobs) {
      const summary = await writeCompCategoryLogbook(job.data.categoryUuid);
      if (summary.failed > 0) {
        // The climbers already written stay written; the retry redoes only what is still owed.
        throw new Error(`Comp logbook write failed for ${summary.failed} climber(s)`);
      }
      if (!summary.skipped) {
        logger.info('[CompLogbook] Wrote a category', { categoryUuid: job.data.categoryUuid, ...summary });
      }
    }
  });
}
