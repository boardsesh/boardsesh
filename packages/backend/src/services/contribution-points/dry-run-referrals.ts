/**
 * The dry run's invite figures (`referral-integration.md` 4.1 and 8.3): what
 * the first credit pass would write, so the owner can retune the taper and
 * pre-veto farmed invites before a cutoff is set. Counts only, never an id.
 *
 * - the cutoff it planned against: the stored one, or the current hour when
 *   none is stored yet (the planner writes nothing without one);
 * - rows and points per taper tier and kind, and historic rows per signup month;
 * - cohorts with 11 or more ranked invitees, and cohorts paying more than 195
 *   (decision 6), each with the number of inviters behind them;
 * - the deal-attributed share of rows and points (`deal_id`, read here only),
 *   and deal invitees now excluded who would otherwise earn, with how many of
 *   them the live ledger already holds a revoked invite row for;
 * - D8: invitees counted by Codex's signals against the science qualifier
 *   (two climbing days at least 7 apart in days 0-20, a third in days 21-35),
 *   and the points the taper pays under each. Days are whole days since
 *   signup of native ticks' `climbed_at`;
 * - D9: inviters whose invite points stay hidden below 5 counted signups,
 *   and the hidden total;
 * - the backstop's cohort count: what one daily backstop enqueues.
 */
import { and, eq, inArray, isNotNull, sql } from 'drizzle-orm';
import { boardseshTicks, contributionPoints, referrals } from '@boardsesh/db/schema';
import {
  CONTRIBUTION_KIND_FAMILIES,
  earnerBucketKey,
  isReferralKind,
  overrideSet,
  planReferralRows,
  rankReferralCohort,
  referralEarnedAt,
  referralTier,
  referralVersionFor,
  REFERRAL_DISPLAY_FLOOR,
  utcMonth,
  type ContributionOverride,
  type DesiredRow,
  type ReferralFact,
} from '@boardsesh/contribution-points';
import type { FeedTransaction } from '../logbook-feed';
import { unique } from './fact-reader';
import { everyReferralCohort } from './referral-cutoff';

/** Decision 6: a cohort paying more than this is listed for review. */
export const REVIEW_COHORT_POINTS = 195;
/** A cohort with this many ranked invitees reaches the third tier. */
export const LARGE_COHORT_INVITEES = 11;

const SCIENCE_ACTIVATION_LAST_DAY = 20;
const SCIENCE_ACTIVATION_GAP_DAYS = 7;
const SCIENCE_RETENTION_DAYS = [21, 35] as const;

type Tally = { rows: number; points: number };
type CohortCount = { cohorts: number; inviters: number };

export type ReferralDryRunReport = {
  cutoff: { at: string; source: 'stored' | 'current hour' };
  /** Keyed `from <position>`, then by kind. */
  tiers: Record<string, Record<string, Tally>>;
  bySignupMonth: Record<string, Tally>;
  largeCohorts: CohortCount;
  cohortsOverReviewPoints: CohortCount;
  dealAttributed: Tally & { rowShare: number | null; pointShare: number | null };
  dealExcludedWouldEarn: { invitees: number; revokedOnLedger: number };
  d8: {
    codex: { activated: number; retained: number; points: number };
    science: { activated: number; retained: number; points: number };
  };
  d9: { inviters: number; hiddenPoints: number };
  backstopCohorts: number;
};

type InviteRow = ReferralFact & { dealAttributed: boolean };

async function readInvites(transaction: FeedTransaction, inviterIds: readonly string[]): Promise<InviteRow[]> {
  if (inviterIds.length === 0) {
    return [];
  }
  const rows = await transaction
    .select({
      referredUserId: referrals.userId,
      referrerId: referrals.referrerId,
      signedUpAt: referrals.signedUpAt,
      excluded: referrals.excluded,
      activated: sql<boolean>`${referrals.activatedAt} IS NOT NULL`,
      retained: sql<boolean>`${referrals.retainedAt} IS NOT NULL`,
      dealAttributed: sql<boolean>`${referrals.dealId} IS NOT NULL`,
    })
    .from(referrals)
    .where(inArray(referrals.referrerId, [...inviterIds]));
  return rows;
}

/** Whole days since signup on which each invitee logged a native tick, within the science's 36 days. */
async function activityDays(transaction: FeedTransaction, inviterIds: readonly string[]) {
  if (inviterIds.length === 0) {
    return new Map<string, number[]>();
  }
  const signup = sql`(${referrals.signedUpAt} AT TIME ZONE 'UTC')`;
  const rows = await transaction
    .selectDistinct({
      userId: referrals.userId,
      day: sql<number>`floor(extract(epoch from (${boardseshTicks.climbedAt} - ${signup})) / 86400)::int`,
    })
    .from(referrals)
    .innerJoin(boardseshTicks, eq(boardseshTicks.userId, referrals.userId))
    .where(
      and(
        inArray(referrals.referrerId, [...inviterIds]),
        eq(boardseshTicks.origin, 'native'),
        sql`${boardseshTicks.climbedAt} >= ${signup}`,
        sql`${boardseshTicks.climbedAt} < ${signup} + interval '36 days'`,
      ),
    );
  const days = new Map<string, number[]>();
  for (const row of rows) {
    days.set(row.userId, [...(days.get(row.userId) ?? []), Number(row.day)]);
  }
  return days;
}

/** The science's qualifier over one invitee's activity days. */
export function scienceQualifies(days: readonly number[]): { activated: boolean; retained: boolean } {
  const early = days.filter((day) => day >= 0 && day <= SCIENCE_ACTIVATION_LAST_DAY);
  const activated = early.length > 0 && Math.max(...early) - Math.min(...early) >= SCIENCE_ACTIVATION_GAP_DAYS;
  const [first, last] = SCIENCE_RETENTION_DAYS;
  return { activated, retained: activated && days.some((day) => day >= first && day <= last) };
}

function add(tally: Tally, row: Pick<DesiredRow, 'points'>): void {
  tally.rows += 1;
  tally.points += row.points;
}

const emptyTally = (): Tally => ({ rows: 0, points: 0 });
const share = (part: number, whole: number) => (whole === 0 ? null : part / whole);

export function createReferralDryRunAccumulator(cutoff: Date, source: ReferralDryRunReport['cutoff']['source']) {
  const tiers: ReferralDryRunReport['tiers'] = {};
  const bySignupMonth: Record<string, Tally> = {};
  const large = { cohorts: 0, inviters: new Set<string>() };
  const overReview = { cohorts: 0, inviters: new Set<string>() };
  const total = emptyTally();
  const deal = emptyTally();
  const dealExcluded: string[] = [];
  const d8 = {
    codex: { activated: 0, retained: 0, points: 0 },
    science: { activated: 0, retained: 0, points: 0 },
  };
  const d9 = { inviters: 0, hiddenPoints: 0 };

  /**
   * One page: the inviters whose cohorts it planned (each in exactly one page,
   * as the page's own climbers), the rows it planned and the vetoes it read.
   */
  async function addPage(
    transaction: FeedTransaction,
    inviterIds: readonly string[],
    desired: readonly DesiredRow[],
    overrides: readonly ContributionOverride[],
  ): Promise<void> {
    const rows = desired.filter((row) => isReferralKind(row.kind));
    const invites = await readInvites(transaction, unique([...inviterIds, ...rows.map((row) => row.userId)]));
    const byInvitee = new Map(invites.map((invite) => [invite.referredUserId, invite]));
    const vetoes = overrideSet(overrides);

    const positions = new Map<string, number>();
    const cohorts = new Map<string, ReferralFact[]>();
    for (const invite of invites) {
      const key = earnerBucketKey(invite.referrerId, utcMonth(invite.signedUpAt));
      cohorts.set(key, [...(cohorts.get(key) ?? []), invite]);
    }
    for (const cohort of cohorts.values()) {
      const ranked = rankReferralCohort(cohort, vetoes);
      ranked.forEach(({ referral, position }) => positions.set(referral.referredUserId, position));
      if (ranked.length >= LARGE_COHORT_INVITEES) {
        large.cohorts += 1;
        large.inviters.add(cohort[0].referrerId);
      }
    }

    const cohortPoints = new Map<string, number>();
    const signups = new Map<string, number>();
    for (const invite of invites) {
      signups.set(invite.referrerId, (signups.get(invite.referrerId) ?? 0) + (invite.excluded ? 0 : 1));
    }
    const pointsByInviter = new Map<string, number>();
    for (const row of rows) {
      const position = positions.get(row.sourceId) ?? 1;
      const tier = `from ${referralTier(position, referralVersionFor(row.bucket).config).fromPosition}`;
      tiers[tier] ??= {};
      tiers[tier][row.kind] ??= emptyTally();
      add(tiers[tier][row.kind], row);
      bySignupMonth[row.bucket] ??= emptyTally();
      add(bySignupMonth[row.bucket], row);
      add(total, row);
      if (byInvitee.get(row.sourceId)?.dealAttributed) {
        add(deal, row);
      }
      const cohortKey = earnerBucketKey(row.userId, row.bucket);
      cohortPoints.set(cohortKey, (cohortPoints.get(cohortKey) ?? 0) + row.points);
      pointsByInviter.set(row.userId, (pointsByInviter.get(row.userId) ?? 0) + row.points);
    }
    for (const [cohortKey, points] of cohortPoints) {
      if (points > REVIEW_COHORT_POINTS) {
        overReview.cohorts += 1;
        overReview.inviters.add(cohortKey.split('\u0000')[0]);
      }
    }
    for (const [inviterId, points] of pointsByInviter) {
      if ((signups.get(inviterId) ?? 0) < REFERRAL_DISPLAY_FLOOR) {
        d9.inviters += 1;
        d9.hiddenPoints += points;
      }
    }
    dealExcluded.push(
      ...invites
        .filter(
          (invite) =>
            invite.dealAttributed &&
            invite.excluded &&
            invite.activated &&
            referralEarnedAt('community_referral_activation', invite.signedUpAt).getTime() <= cutoff.getTime(),
        )
        .map((invite) => invite.referredUserId),
    );
    await addD8(transaction, invites, rows, overrides);
  }

  async function addD8(
    transaction: FeedTransaction,
    invites: readonly InviteRow[],
    rows: readonly DesiredRow[],
    overrides: readonly ContributionOverride[],
  ): Promise<void> {
    const days = await activityDays(transaction, unique(invites.map((invite) => invite.referrerId)));
    const counted = invites.filter((invite) => !invite.excluded);
    const science = counted.map((invite) => ({
      ...invite,
      ...scienceQualifies(days.get(invite.referredUserId) ?? []),
    }));
    d8.codex.activated += counted.filter((invite) => invite.activated).length;
    d8.codex.retained += counted.filter((invite) => invite.activated && invite.retained).length;
    d8.codex.points += rows.reduce((sum, row) => sum + row.points, 0);
    d8.science.activated += science.filter((invite) => invite.activated).length;
    d8.science.retained += science.filter((invite) => invite.retained).length;
    const sciencePlan = planReferralRows({ referrals: science, referralCutoff: cutoff, overrides });
    d8.science.points += sciencePlan.reduce((sum, row) => sum + row.points, 0);
  }

  async function finish(transaction: FeedTransaction): Promise<ReferralDryRunReport> {
    const excludedIds = unique(dealExcluded);
    const revoked =
      excludedIds.length === 0
        ? []
        : await transaction
            .selectDistinct({ sourceId: contributionPoints.sourceId })
            .from(contributionPoints)
            .where(
              and(
                inArray(contributionPoints.kind, [...CONTRIBUTION_KIND_FAMILIES.referral]),
                inArray(contributionPoints.sourceId, excludedIds),
                isNotNull(contributionPoints.revokedAt),
              ),
            );
    return {
      cutoff: { at: cutoff.toISOString(), source },
      tiers,
      bySignupMonth,
      largeCohorts: { cohorts: large.cohorts, inviters: large.inviters.size },
      cohortsOverReviewPoints: { cohorts: overReview.cohorts, inviters: overReview.inviters.size },
      dealAttributed: { ...deal, rowShare: share(deal.rows, total.rows), pointShare: share(deal.points, total.points) },
      dealExcludedWouldEarn: { invitees: excludedIds.length, revokedOnLedger: revoked.length },
      d8,
      d9,
      backstopCohorts: (await everyReferralCohort(transaction)).length,
    };
  }

  return { addPage, finish };
}
