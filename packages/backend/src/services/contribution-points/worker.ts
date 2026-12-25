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
 *   creates the cursor at the feed horizon and asks for a full rebuild, which
 *   waits for an operator. Until the rebuild has its facts, runs keep the facts
 *   current and write no ledger rows (tail.ts).
 * - **Rebuilds run here too.** After each tail page, one page of a running
 *   rebuild (rebuild.ts), so the ledger keeps a single writer.
 * - **`CONTRIBUTION_POINTS_WRITES=off`** stops a run before its first page and
 *   holds the cursor (flag.ts).
 * - **Referral cutoff first.** Each run starts by moving the stored referral
 *   cutoff to the current hour and enqueuing the invite cohorts it crossed,
 *   or every cohort once a day (referral-cutoff.ts). It reads the
 *   `contribution-points` flag once, outside any transaction, and passes it
 *   down: Community builder progress is recorded only while it is on.
 */
import type { PgBoss } from 'pg-boss';
import { CONTRIBUTION_POINTS_QUEUE } from '@boardsesh/db/job-queue-schema';
import { db, type Database } from '../../db/client';
import { logger } from '../../utils/logger';
import { areContributionPointWritesEnabled, type ContributionEnvironment } from './flag';
import type { ContributionPageSizes } from './outbox-pages';
import { isContributionPointsReadEnabled } from './read-flag';
import { runRebuildPage, type RebuildPageResult } from './rebuild';
import { advanceReferralCutoff, type ReferralCutoffAdvance } from './referral-cutoff';
import { runContributionPage, type ContributionPageResult } from './tail';

/** Every minute: new points show up "within a few minutes". */
export const CONTRIBUTION_POINTS_CRON = '* * * * *';

/** A run stops starting pages after this long, under the queue's 1,800 s expiry. */
export const CONTRIBUTION_POINTS_RUN_BUDGET_MS = 25 * 60 * 1000;

export type ContributionRunSummary = Omit<ContributionPageResult, 'hasMore'> & {
  pages: number;
  skipped: boolean;
  rebuildPages: number;
  /** Where the rebuild stood after the run's last page. */
  rebuildPhase: RebuildPageResult['phase'];
  totalsCorrected: number;
  /** The referral cutoff step this run took, or null when it had nothing to do. */
  referralCutoff: ReferralCutoffAdvance | null;
};

function emptySummary(skipped: boolean): ContributionRunSummary {
  return {
    pages: 0,
    skipped,
    changes: 0,
    dirtyKeys: 0,
    groups: 0,
    referralCohorts: 0,
    inserted: 0,
    revoked: 0,
    superseded: 0,
    restored: 0,
    anonymised: 0,
    rebuildRequested: false,
    rebuildPending: false,
    rebuildPages: 0,
    rebuildPhase: 'idle',
    totalsCorrected: 0,
    referralCutoff: null,
  };
}

function addCounts(summary: ContributionRunSummary, page: Omit<ContributionPageResult, 'hasMore'> | RebuildPageResult) {
  summary.inserted += page.inserted;
  summary.revoked += page.revoked;
  summary.superseded += page.superseded;
  summary.restored += page.restored;
  summary.anonymised += page.anonymised;
}

/** The body of the job. Throws on a database error so pg-boss retries; the cursor only moves on commit. */
export async function runContributionPoints(
  options: {
    database?: Database;
    environment?: ContributionEnvironment;
    budgetMs?: number;
    pageSizes?: ContributionPageSizes;
    /** The `contribution-points` flag; read once here when absent. */
    contributorsEnabled?: boolean;
  } = {},
): Promise<ContributionRunSummary> {
  if (!areContributionPointWritesEnabled(options.environment)) {
    return emptySummary(true);
  }
  const deadline = Date.now() + (options.budgetMs ?? CONTRIBUTION_POINTS_RUN_BUDGET_MS);
  const summary = emptySummary(false);
  const database = options.database ?? db;
  const pageOptions = {
    contributorsEnabled:
      options.contributorsEnabled ??
      (await isContributionPointsReadEnabled({ ...(options.environment ?? process.env) })),
  };
  summary.referralCutoff = await advanceReferralCutoff(database);
  for (;;) {
    const { hasMore, ...page } = await runContributionPage(database, options.pageSizes, pageOptions);
    summary.pages += 1;
    summary.changes += page.changes;
    summary.dirtyKeys += page.dirtyKeys;
    summary.groups += page.groups;
    summary.referralCohorts += page.referralCohorts;
    addCounts(summary, page);
    summary.rebuildRequested ||= page.rebuildRequested;
    summary.rebuildPending = page.rebuildPending;
    const rebuild = await runRebuildPage(database, pageOptions);
    summary.rebuildPhase = rebuild.phase;
    if (rebuild.phase !== 'idle' && rebuild.phase !== 'requested') {
      summary.rebuildPages += 1;
      summary.totalsCorrected += rebuild.totalsCorrected;
      addCounts(summary, rebuild);
    }
    if ((!hasMore && !rebuild.hasMore) || Date.now() >= deadline) {
      return summary;
    }
  }
}

/** A rebuild that waits for an operator is logged at most this often. */
const WAITING_REBUILD_LOG_MS = 60 * 60 * 1000;
let waitingRebuildLoggedAt = 0;

export async function startContributionPoints(boss: PgBoss): Promise<void> {
  await boss.schedule(CONTRIBUTION_POINTS_QUEUE, CONTRIBUTION_POINTS_CRON, null, { tz: 'UTC' });
  await boss.work(CONTRIBUTION_POINTS_QUEUE, async () => {
    const summary = await runContributionPoints();
    if (summary.rebuildRequested) {
      logger.warn('[ContributionPoints] Cursor restarted at the feed horizon; a full rebuild is requested');
    }
    if (summary.rebuildPhase === 'requested' && Date.now() - waitingRebuildLoggedAt >= WAITING_REBUILD_LOG_MS) {
      waitingRebuildLoggedAt = Date.now();
      logger.warn(
        '[ContributionPoints] A full rebuild waits for an operator; no ledger rows are written until it starts (docs/product/contribution-points.md)',
      );
    }
    // Cohorts replanned, not rows written: the daily backstop replans every cohort and may write nothing.
    if (summary.referralCohorts > 0) {
      logger.info('[ContributionPoints] Referral cohorts replanned', {
        cohorts: summary.referralCohorts,
        cutoff: summary.referralCutoff,
      });
    }
    if (summary.groups > 0 || summary.anonymised > 0 || summary.rebuildPages > 0) {
      logger.info('[ContributionPoints] Run finished', summary);
    }
  });
}
