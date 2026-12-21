/**
 * The contribution points worker (#8409, plan 5.4): the one writer of the
 * `contribution_*` tables.
 *
 * - **Every minute, on the job queue.** `CONTRIBUTION_POINTS_QUEUE` is created by
 *   the migrator with the `exclusive` policy, so one run is queued or running
 *   across every replica. Copied from climb-popularity-refresh.ts.
 * - **Pages until caught up.** Each page is one transaction (tail.ts); a run
 *   keeps paging while a page comes back full and stops starting pages after
 *   25 minutes, under the queue's 30-minute expiry.
 * - **A deploy costs nothing.** Nothing runs on boot; the first cron tick
 *   creates the cursor at the feed horizon and asks for a full rebuild. Until
 *   the rebuild clears `rebuild_cursor`, runs keep the facts current and write
 *   no ledger rows (tail.ts).
 * - **`CONTRIBUTION_POINTS_WRITES=off`** stops a run before its first page and
 *   holds the cursor (flag.ts).
 */
import type { PgBoss } from 'pg-boss';
import { CONTRIBUTION_POINTS_QUEUE } from '@boardsesh/db/job-queue-schema';
import { db, type Database } from '../../db/client';
import { logger } from '../../utils/logger';
import { areContributionPointWritesEnabled, type ContributionEnvironment } from './flag';
import type { ContributionPageSizes } from './outbox-pages';
import { runContributionPage, type ContributionPageResult } from './tail';

/** Every minute: new points show up "within a few minutes". */
export const CONTRIBUTION_POINTS_CRON = '* * * * *';

/** A run stops starting pages after this long, under the queue's 1,800 s expiry. */
export const CONTRIBUTION_POINTS_RUN_BUDGET_MS = 25 * 60 * 1000;

export type ContributionRunSummary = Omit<ContributionPageResult, 'hasMore'> & { pages: number; skipped: boolean };

function emptySummary(skipped: boolean): ContributionRunSummary {
  return {
    pages: 0,
    skipped,
    changes: 0,
    dirtyKeys: 0,
    groups: 0,
    inserted: 0,
    revoked: 0,
    superseded: 0,
    restored: 0,
    anonymised: 0,
    rebuildRequested: false,
    rebuildPending: false,
  };
}

/** The body of the job. Throws on a database error so pg-boss retries; the cursor only moves on commit. */
export async function runContributionPoints(
  options: {
    database?: Database;
    environment?: ContributionEnvironment;
    budgetMs?: number;
    pageSizes?: ContributionPageSizes;
  } = {},
): Promise<ContributionRunSummary> {
  if (!areContributionPointWritesEnabled(options.environment)) {
    return emptySummary(true);
  }
  const deadline = Date.now() + (options.budgetMs ?? CONTRIBUTION_POINTS_RUN_BUDGET_MS);
  const summary = emptySummary(false);
  for (;;) {
    const { hasMore, ...page } = await runContributionPage(options.database ?? db, options.pageSizes);
    summary.pages += 1;
    summary.changes += page.changes;
    summary.dirtyKeys += page.dirtyKeys;
    summary.groups += page.groups;
    summary.inserted += page.inserted;
    summary.revoked += page.revoked;
    summary.superseded += page.superseded;
    summary.restored += page.restored;
    summary.anonymised += page.anonymised;
    summary.rebuildRequested ||= page.rebuildRequested;
    summary.rebuildPending = page.rebuildPending;
    if (!hasMore || Date.now() >= deadline) {
      return summary;
    }
  }
}

export async function startContributionPoints(boss: PgBoss): Promise<void> {
  await boss.schedule(CONTRIBUTION_POINTS_QUEUE, CONTRIBUTION_POINTS_CRON, null, { tz: 'UTC' });
  await boss.work(CONTRIBUTION_POINTS_QUEUE, async () => {
    const summary = await runContributionPoints();
    if (summary.rebuildRequested) {
      logger.warn('[ContributionPoints] Cursor restarted at the feed horizon; a full rebuild is requested');
    }
    if (summary.groups > 0 || summary.anonymised > 0) {
      logger.info('[ContributionPoints] Run finished', summary);
    }
  });
}
