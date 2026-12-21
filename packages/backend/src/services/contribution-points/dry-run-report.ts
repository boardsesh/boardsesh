/**
 * What a dry-run rebuild reports (#8409, `science-alignment.md` section 5
 * and 8, PR 5): the numbers the owner retunes the prices, the caps and the
 * provisional rung ladder against, side by side with the karma reward model
 * they come from. Pure: the dry run feeds it each page's desired rows and
 * diff, and it keeps per-earner and per-bucket sums, never a row.
 *
 * - points and rows per kind and per category, and each category's share;
 *   karma is the `help` category (#8422);
 * - points per user-week (an earner and the ISO week of `earned_at`): the
 *   model's percentiles, and the share the top 1% of user-weeks hold, for all
 *   points and for karma separately, since karma concentrates far more;
 * - how many buckets reached each cap;
 * - the rung distribution under the provisional ladder;
 * - each setter's share of setting points from their top three senders, the
 *   ring detector now that no sender-diversity guard remains;
 * - the share of rows that name a gym or a board, and what a real rebuild
 *   would write against today's ledger.
 *
 * The report carries counts and shares only, never an id, so it can go to a
 * log or a terminal as it is.
 */
import {
  isoWeek,
  isoWeekStart,
  isIsoWeek,
  rungFor,
  versionAt,
  type ContributionCategory,
  type DesiredRow,
  type RewardConfig,
  type RowDiffPlan,
} from '@boardsesh/contribution-points';
import {
  percentile,
  share,
  summarise,
  summariseWeeks,
  topFractionShare,
  type DistributionSummary,
  type WeeklySummary,
} from './dry-run-stats';

/** Setters need more than this many distinct senders before their top-3 share means anything. */
export const TOP_SENDER_COUNT = 3;

/** A share at or above this from a setter's top three senders is worth a look for rings. */
export const CONCENTRATED_SHARE = 0.8;

const CATEGORIES: readonly ContributionCategory[] = ['climbing', 'setting', 'help', 'community'];

/** The caps the report counts hits of: each is per earner and ISO week. */
export type CapName = 'sendCap' | 'strengthCap' | 'ratingBundleCap' | 'betaCap' | 'setterWeeklyCap';

export type CategoryTotals = { rows: number; points: number; share: number | null };

export type DryRunReport = {
  climbers: number;
  pages: number;
  earners: number;
  totalPoints: number;
  rowsByKind: Record<string, { rows: number; points: number }>;
  /** Karma is `help`. */
  categories: Record<ContributionCategory, CategoryTotals>;
  weekly: {
    /** Earner-weeks with at least one point. */
    userWeeks: number;
    total: WeeklySummary;
    /** Over the same user-weeks, a week without karma counting as 0. */
    karma: WeeklySummary;
    top1PercentShare: { total: number | null; karma: number | null };
  };
  /** Buckets (earner and ISO week) that reached each cap. */
  capHits: Record<CapName, number>;
  /** Earners per rung; `none` is under the first floor. */
  rungDistribution: Record<string, number>;
  /** Setters with at least one setting row (another climber sent their climb). */
  settersWithOutsideSends: { count: number; medianRung: number | null; topPercentRung: number | null };
  /** Each setter's share of setting points from their top three senders. */
  topSenderShare: DistributionSummary & {
    /** Setters with three or fewer senders, whose share is 1 by construction. */
    settersWithFewSenders: number;
    concentratedSetters: number;
  };
  /** Rows that carry a place, and how many of those name a gym or a board. */
  place: { rowsWithPlace: number; gymShare: number | null; boardShare: number | null };
  /** What a real rebuild would write against today's ledger. */
  diff: { insert: number; revoke: number; supersede: number; restore: number; supersededRate: number | null };
};

/** One earner's bucket: rows and points per cap that counts in it. */
type BucketCount = Record<CapName, number> & { bundles: Set<string> };

function emptyBucketCount(): BucketCount {
  return { sendCap: 0, strengthCap: 0, ratingBundleCap: 0, betaCap: 0, setterWeeklyCap: 0, bundles: new Set() };
}

/** Add a row to its bucket's count of the cap it falls under, if any. */
function countTowardCap(count: BucketCount, row: DesiredRow): void {
  if (row.kind === 'climb_first_send') {
    count.sendCap += 1;
  } else if (row.kind === 'climb_strength') {
    count.strengthCap += 1;
  } else if (row.kind.startsWith('help_rating_')) {
    count.bundles.add(row.sourceId);
    count.ratingBundleCap = count.bundles.size;
  } else if (row.kind.startsWith('help_beta_')) {
    count.betaCap += 1;
  } else if (row.category === 'setting') {
    count.setterWeeklyCap += row.points;
  }
}

function capLimits(config: RewardConfig): Record<CapName, number> {
  return {
    sendCap: config.sendCap,
    strengthCap: Math.min(config.strengthCap, config.sendCap),
    ratingBundleCap: config.ratingBundleCap,
    betaCap: config.betaCap,
    setterWeeklyCap: config.setterWeeklyCap,
  };
}

export function createDryRunAccumulator() {
  const lifetimeByEarner = new Map<string, number>();
  const weekTotals = new Map<string, { total: number; karma: number }>();
  const bucketCounts = new Map<string, BucketCount>();
  const settingBySetter = new Map<string, Map<string, number>>();
  const rowsByKind: DryRunReport['rowsByKind'] = {};
  const categoryTotals = new Map<ContributionCategory, { rows: number; points: number }>();
  const place = { rowsWithPlace: 0, withGym: 0, withBoard: 0 };
  const diff = { insert: 0, revoke: 0, supersede: 0, restore: 0 };
  let climbers = 0;
  let pages = 0;

  function addRow(row: DesiredRow): void {
    lifetimeByEarner.set(row.userId, (lifetimeByEarner.get(row.userId) ?? 0) + row.points);
    const kindTotals = rowsByKind[row.kind] ?? { rows: 0, points: 0 };
    kindTotals.rows += 1;
    kindTotals.points += row.points;
    rowsByKind[row.kind] = kindTotals;
    const categoryTotal = categoryTotals.get(row.category) ?? { rows: 0, points: 0 };
    categoryTotal.rows += 1;
    categoryTotal.points += row.points;
    categoryTotals.set(row.category, categoryTotal);

    const weekKey = `${row.userId}\u0000${isoWeek(row.earnedAt)}`;
    const week = weekTotals.get(weekKey) ?? { total: 0, karma: 0 };
    week.total += row.points;
    week.karma += row.category === 'help' ? row.points : 0;
    weekTotals.set(weekKey, week);
    if (isIsoWeek(row.bucket)) {
      const bucketKey = `${row.userId}\u0000${row.bucket}`;
      const count = bucketCounts.get(bucketKey) ?? emptyBucketCount();
      countTowardCap(count, row);
      bucketCounts.set(bucketKey, count);
    }

    if (row.category === 'setting' && row.actorId) {
      const bySender = settingBySetter.get(row.userId) ?? new Map<string, number>();
      bySender.set(row.actorId, (bySender.get(row.actorId) ?? 0) + row.points);
      settingBySetter.set(row.userId, bySender);
    }
    if (row.boardType !== null) {
      place.rowsWithPlace += 1;
      place.withGym += row.gymId === null ? 0 : 1;
      place.withBoard += row.boardId === null ? 0 : 1;
    }
  }

  function addPage(climberCount: number, desired: readonly DesiredRow[], plan: RowDiffPlan): void {
    pages += 1;
    climbers += climberCount;
    desired.forEach(addRow);
    diff.insert += plan.insert.length;
    diff.revoke += plan.revoke.length;
    diff.supersede += plan.supersede.length;
    diff.restore += plan.restore.length;
  }

  function capHits(): Record<CapName, number> {
    const hits: Record<CapName, number> = {
      sendCap: 0,
      strengthCap: 0,
      ratingBundleCap: 0,
      betaCap: 0,
      setterWeeklyCap: 0,
    };
    for (const [bucketKey, count] of bucketCounts) {
      const limits = capLimits(versionAt(isoWeekStart(bucketKey.split('\u0000')[1])).config);
      for (const cap of Object.keys(hits) as CapName[]) {
        hits[cap] += count[cap] >= limits[cap] ? 1 : 0;
      }
    }
    return hits;
  }

  function topSenderShare(): DryRunReport['topSenderShare'] {
    const shares: number[] = [];
    let settersWithFewSenders = 0;
    for (const bySender of settingBySetter.values()) {
      if (bySender.size <= TOP_SENDER_COUNT) {
        settersWithFewSenders += 1;
        continue;
      }
      const points = [...bySender.values()].sort((left, right) => right - left);
      const total = points.reduce((sum, value) => sum + value, 0);
      shares.push(points.slice(0, TOP_SENDER_COUNT).reduce((sum, value) => sum + value, 0) / total);
    }
    return {
      ...summarise(shares),
      settersWithFewSenders,
      concentratedSetters: shares.filter((value) => value >= CONCENTRATED_SHARE).length,
    };
  }

  function finish(): DryRunReport {
    const rungDistribution: Record<string, number> = {};
    for (const lifetime of lifetimeByEarner.values()) {
      const rung = String(rungFor(lifetime).rung ?? 'none');
      rungDistribution[rung] = (rungDistribution[rung] ?? 0) + 1;
    }
    const setterRungs = [...settingBySetter.keys()]
      .map((setterId) => rungFor(lifetimeByEarner.get(setterId) ?? 0).rung ?? 0)
      .sort((left, right) => left - right);
    const totalPoints = [...lifetimeByEarner.values()].reduce((sum, points) => sum + points, 0);
    const categories = Object.fromEntries(
      CATEGORIES.map((category) => {
        const { rows, points } = categoryTotals.get(category) ?? { rows: 0, points: 0 };
        return [category, { rows, points, share: share(points, totalPoints) }];
      }),
    ) as Record<ContributionCategory, CategoryTotals>;
    const weeks = [...weekTotals.values()];
    const weeklyTotals = weeks.map((week) => week.total);
    const weeklyKarma = weeks.map((week) => week.karma);
    return {
      climbers,
      pages,
      earners: lifetimeByEarner.size,
      totalPoints,
      rowsByKind,
      categories,
      weekly: {
        userWeeks: weeks.length,
        total: summariseWeeks(weeklyTotals),
        karma: summariseWeeks(weeklyKarma),
        top1PercentShare: { total: topFractionShare(weeklyTotals), karma: topFractionShare(weeklyKarma) },
      },
      capHits: capHits(),
      rungDistribution,
      settersWithOutsideSends: {
        count: setterRungs.length,
        medianRung: percentile(setterRungs, 0.5),
        topPercentRung: percentile(setterRungs, 0.99),
      },
      topSenderShare: topSenderShare(),
      place: {
        rowsWithPlace: place.rowsWithPlace,
        gymShare: share(place.withGym, place.rowsWithPlace),
        boardShare: share(place.withBoard, place.rowsWithPlace),
      },
      diff: { ...diff, supersededRate: share(diff.supersede, diff.insert + diff.restore) },
    };
  }

  return { addPage, finish };
}
