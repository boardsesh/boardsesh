import { COMP_LOGBOOK_QUEUE, COMP_LOGBOOK_QUEUE_OPTIONS } from '@boardsesh/db/job-queue-schema';
import type { DbTransaction } from '../../db/after-commit';
import { logger } from '../../utils/logger';
import { enqueueOn, getJobQueue } from '../job-queue';

/**
 * The `comp-logbook-write` job: one per category, keyed by its uuid
 * (push-sweep-queues.ts). Enqueued inside the transaction that ended,
 * published, voided or claimed, so a rolled-back move queues nothing and the
 * worker only ever sees committed state.
 */

export type CompLogbookJob = { categoryUuid: string };

/**
 * Queue a write for the category inside `tx`: the job becomes visible when
 * `tx` commits, so it plans from a state that includes this change. Without a
 * running queue (tests, a boot whose queue failed) the write is skipped and
 * logged; the next End, Publish, void or claim queues it again.
 */
export async function enqueueCompLogbookWrite(tx: DbTransaction, categoryUuid: string): Promise<void> {
  const boss = getJobQueue();
  if (!boss) {
    logger.warn('[CompLogbook] Job queue not running; logbook write not queued', { categoryUuid });
    return;
  }
  const { policy: _policy, expireInSeconds: _expire, ...sendOptions } = COMP_LOGBOOK_QUEUE_OPTIONS;
  await boss.send(COMP_LOGBOOK_QUEUE, { categoryUuid } satisfies CompLogbookJob, {
    ...sendOptions,
    singletonKey: categoryUuid,
    db: enqueueOn(tx),
  });
}
