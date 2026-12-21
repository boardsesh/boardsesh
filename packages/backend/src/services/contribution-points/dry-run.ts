/**
 * A dry-run rebuild (#8409, plan 5.8 and 7.5): the same walk and the same
 * planners as the rebuild's plan phase (rebuild.ts), reading native sends
 * straight from `boardsesh_ticks` instead of the facts table, so it gives the
 * launch backfill's answer on the read-only standby before anything is
 * written. It writes nothing; the caller holds one REPEATABLE READ READ ONLY
 * transaction so every page sees the same snapshot.
 *
 * The report (dry-run-report.ts) carries the rung distribution, each setter's
 * share of points from their top three senders, the share of rows that name a
 * gym, what a rebuild would change in today's ledger, how much of the ledger
 * so far is superseded history, and the adversarial profile.
 */
import { count, eq } from 'drizzle-orm';
import { contributionPoints } from '@boardsesh/db/schema';
import type { FeedTransaction } from '../logbook-feed';
import { simulateAdversarialProfile, type AdversarialProfileReport } from './adversarial-profile';
import { createDryRunAccumulator, type DryRunReport } from './dry-run-report';
import { createFactReader } from './fact-reader';
import { REBUILD_USER_PAGE_SIZE } from './rebuild';
import { nextRebuildUserPage } from './rebuild-users';
import { planScopes, userScopes } from './replan';
import type { TickSourceName } from './tick-sources';

export type LedgerHistory = {
  rows: number;
  supersededRows: number;
  supersededShare: number | null;
};

export type ContributionDryRun = DryRunReport & {
  ledger: LedgerHistory;
  adversarialProfile: AdversarialProfileReport;
};

export type DryRunOptions = {
  pageSize?: number;
  /** `ticks` (the default) reads `boardsesh_ticks`; `facts` reads the worker's copy. */
  ticksFrom?: TickSourceName;
  /** Called after each page, for progress on a long run. */
  onPage?: (climbersSoFar: number) => void;
};

/** How much of the ledger is history left by supersedes (plan 5.8 "Cost"). */
async function readLedgerHistory(transaction: FeedTransaction): Promise<LedgerHistory> {
  const [ledgerCount] = await transaction.select({ rows: count() }).from(contributionPoints);
  const [supersededCount] = await transaction
    .select({ rows: count() })
    .from(contributionPoints)
    .where(eq(contributionPoints.revokeReason, 'superseded'));
  const rows = ledgerCount?.rows ?? 0;
  const supersededRows = supersededCount?.rows ?? 0;
  return { rows, supersededRows, supersededShare: rows === 0 ? null : supersededRows / rows };
}

export async function dryRunContributionRebuild(
  transaction: FeedTransaction,
  options: DryRunOptions = {},
): Promise<ContributionDryRun> {
  const pageSize = options.pageSize ?? REBUILD_USER_PAGE_SIZE;
  const ticksFrom = options.ticksFrom ?? 'ticks';
  const report = createDryRunAccumulator();
  let after = '';
  let climbersSoFar = 0;
  for (;;) {
    const userIds = await nextRebuildUserPage(transaction, after, pageSize, ticksFrom);
    if (userIds.length === 0) {
      break;
    }
    // A reader per page, so its climb and account caches stay one page big.
    const { desired, plan } = await planScopes(
      transaction,
      userScopes(userIds),
      createFactReader(transaction, ticksFrom),
    );
    report.addPage(userIds.length, desired, plan);
    climbersSoFar += userIds.length;
    options.onPage?.(climbersSoFar);
    after = userIds[userIds.length - 1];
  }
  return {
    ...report.finish(),
    ledger: await readLedgerHistory(transaction),
    adversarialProfile: simulateAdversarialProfile(),
  };
}
