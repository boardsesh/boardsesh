/**
 * A dry-run rebuild (#8409, plan 5.8 and 7.5; `science-alignment.md` 8,
 * PR 5): the same walk, scopes and planners as the rebuild's plan phase
 * (rebuild.ts), reading ticks straight from `boardsesh_ticks` instead of the
 * facts and blocker tables (tick-sources.ts), so it gives the launch
 * backfill's answer on the read-only standby before anything is written. It
 * writes nothing; the caller holds one REPEATABLE READ READ ONLY transaction
 * so every page sees the same snapshot.
 *
 * The report (dry-run-report.ts) carries points per category and per
 * user-week, the top 1% shares of points and of karma, cap hits, the rung
 * distribution, each setter's share of points from their top three senders,
 * the share of rows that name a gym, what a rebuild would change in today's
 * ledger, how much of the ledger so far is superseded history, and the
 * adversarial profile. With a baseline (dry-run-baseline.ts) it also sets the
 * figures beside the karma reward model's.
 */
import { count, eq } from 'drizzle-orm';
import { contributionPoints } from '@boardsesh/db/schema';
import type { FeedTransaction } from '../logbook-feed';
import { simulateAdversarialProfile, type AdversarialProfileReport } from './adversarial-profile';
import { compareWithBaseline, type BaselineLine, type ScienceBaseline } from './dry-run-baseline';
import { createDryRunAccumulator, type DryRunReport } from './dry-run-report';
import { REBUILD_USER_PAGE_SIZE } from './rebuild';
import { wholeClimberScopes } from './rebuild-scopes';
import { nextRebuildUserPage } from './rebuild-users';
import { planScopes } from './replan';
import { planningReader, type TickSourceName } from './tick-sources';

export type LedgerHistory = {
  rows: number;
  supersededRows: number;
  supersededShare: number | null;
};

export type ContributionDryRun = DryRunReport & {
  ledger: LedgerHistory;
  adversarialProfile: AdversarialProfileReport;
  /** Present when a baseline was passed. */
  baseline?: BaselineLine[];
};

export type DryRunOptions = {
  pageSize?: number;
  /** `ticks` (the default) reads `boardsesh_ticks`; `facts` reads the worker's copy. */
  ticksFrom?: TickSourceName;
  /** Called after each page, for progress on a long run. */
  onPage?: (climbersSoFar: number) => void;
  /** The karma reward model's figures, to set beside the dry run's. */
  baseline?: ScienceBaseline;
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
    const reader = planningReader(transaction, ticksFrom);
    const scopes = await wholeClimberScopes(transaction, reader, userIds);
    const { desired, plan } = await planScopes(transaction, scopes, reader);
    report.addPage(userIds.length, desired, plan);
    climbersSoFar += userIds.length;
    options.onPage?.(climbersSoFar);
    after = userIds[userIds.length - 1];
  }
  const finished = report.finish();
  return {
    ...finished,
    ledger: await readLedgerHistory(transaction),
    adversarialProfile: simulateAdversarialProfile(),
    ...(options.baseline ? { baseline: compareWithBaseline(finished, options.baseline) } : {}),
  };
}
