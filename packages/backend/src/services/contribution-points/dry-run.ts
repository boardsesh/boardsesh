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
 * user-week, the top 1% shares of points and of karma, cap hits (each page is
 * planned a second time with every cap lifted, to count the candidates a cap
 * clipped), the rung distribution over lifetime points and at 3 and 12 months
 * of tenure, each setter's share of points from their top three senders, the
 * share of rows that name a gym, what a rebuild would change in today's
 * ledger, how much of the ledger so far is superseded history, the deviation
 * counts of `science-alignment.md` section 7 (dry-run-deviations.ts) and the
 * adversarial profile. With a baseline (dry-run-baseline.ts) it also sets the
 * figures beside the karma reward model's, and the adversarial profile gets
 * its pace target from the model's 99th-percentile week.
 *
 * Invites are planned against the stored referral cutoff, or the current hour
 * when none is stored yet (before the first `start` or `referral-cutoff init`
 * the planner would write nothing); the report says which
 * (dry-run-referrals.ts).
 */
import { and, count, eq, inArray } from 'drizzle-orm';
import { contributionPoints, userProfiles } from '@boardsesh/db/schema';
import { CONTRIBUTION_PRICE_VERSIONS, type ContributionPriceVersion } from '@boardsesh/contribution-points';
import type { FeedTransaction } from '../logbook-feed';
import { simulateAdversarialProfile, type AdversarialProfileReport } from './adversarial-profile';
import { compareWithBaseline, type BaselineLine, type ScienceBaseline } from './dry-run-baseline';
import { createDeviationAccumulator, recordingReader, type DeviationReport } from './dry-run-deviations';
import { createReferralDryRunAccumulator, type ReferralDryRunReport } from './dry-run-referrals';
import { createDryRunAccumulator, type DryRunReport } from './dry-run-report';
import { REBUILD_USER_PAGE_SIZE } from './rebuild';
import { wholeClimberScopes } from './rebuild-scopes';
import { nextRebuildUserPage } from './rebuild-users';
import { readReferralCutoff, referralCutoffHour } from './referral-cutoff';
import { invitersOf } from './referral-facts';
import { planScopes } from './replan';
import { planningReader, type TickSourceName } from './tick-sources';

export type LedgerHistory = {
  rows: number;
  supersededRows: number;
  supersededShare: number | null;
};

export type ContributionDryRun = DryRunReport & {
  ledger: LedgerHistory;
  deviations: DeviationReport;
  referrals: ReferralDryRunReport;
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
  /** The snapshot's time, for tenure. Defaults to now. */
  asOf?: Date;
};

/** The shipped prices with every cap lifted: the candidates each cap chose from. */
const UNCAPPED_PRICE_VERSIONS: readonly ContributionPriceVersion[] = CONTRIBUTION_PRICE_VERSIONS.map((version) => ({
  ...version,
  config: {
    ...version.config,
    sendCap: Infinity,
    strengthCap: Infinity,
    ratingBundleCap: Infinity,
    betaCap: Infinity,
    setterWeeklyCap: Infinity,
  },
}));

/** The earners among these with a private profile (D2). */
async function privateProfilesOf(transaction: FeedTransaction, userIds: readonly string[]): Promise<Set<string>> {
  if (userIds.length === 0) {
    return new Set();
  }
  const rows = await transaction
    .select({ userId: userProfiles.userId })
    .from(userProfiles)
    .where(and(inArray(userProfiles.userId, [...new Set(userIds)]), eq(userProfiles.isPrivate, true)));
  return new Set(rows.map((row) => row.userId));
}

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
  const report = createDryRunAccumulator({ asOf: options.asOf });
  const deviations = createDeviationAccumulator();
  const storedCutoff = await readReferralCutoff(transaction);
  const referralCutoff = storedCutoff ?? referralCutoffHour(options.asOf ?? new Date());
  const referralReport = createReferralDryRunAccumulator(referralCutoff, storedCutoff ? 'stored' : 'current hour');
  let after = '';
  let climbersSoFar = 0;
  for (;;) {
    const userIds = await nextRebuildUserPage(transaction, after, pageSize, ticksFrom);
    if (userIds.length === 0) {
      break;
    }
    // A reader per page, so its climb and account caches stay one page big.
    const recorded = recordingReader(planningReader(transaction, ticksFrom));
    const scopes = await wholeClimberScopes(transaction, recorded.reader, userIds);
    const { desired, plan, betas, alternate } = await planScopes(transaction, scopes, recorded.reader, {
      alternatePriceVersions: UNCAPPED_PRICE_VERSIONS,
      referralCutoff,
    });
    report.addPage(userIds.length, desired, plan, { uncapped: alternate });
    await referralReport.addPage(transaction, invitersOf(scopes.referral), desired, await recorded.reader.overrides());
    deviations.addPage({
      pageUserIds: userIds,
      desired,
      ticks: recorded.ticks,
      climbs: recorded.climbs,
      betas,
      privateProfiles: await privateProfilesOf(
        transaction,
        desired.map((row) => row.userId),
      ),
    });
    climbersSoFar += userIds.length;
    options.onPage?.(climbersSoFar);
    after = userIds[userIds.length - 1];
  }
  const finished = report.finish();
  return {
    ...finished,
    ledger: await readLedgerHistory(transaction),
    deviations: deviations.finish(),
    referrals: await referralReport.finish(transaction),
    adversarialProfile: simulateAdversarialProfile({ paceWeeklyPoints: options.baseline?.weeklyTotal.p99 }),
    ...(options.baseline ? { baseline: compareWithBaseline(finished, options.baseline) } : {}),
  };
}
