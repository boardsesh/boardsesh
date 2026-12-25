/**
 * What a dry-run rebuild reports (#8409, `science-alignment.md` section 5
 * and 8, PR 5): the numbers the owner retunes the prices, the caps and the
 * provisional rung ladder against, side by side with the karma reward model
 * they come from. Pure: the dry run feeds it each page's desired rows and
 * diff, and it keeps per-earner and per-bucket sums, never a row.
 *
 * - points and rows per kind and per category, and each category's share;
 *   karma is the `help` category (#8422);
 * - points per user-week (an earner and the ISO week a row is capped in, its
 *   `bucket`, as the model bins a late rating field in its opportunity's
 *   week): the model's percentiles, and the share the top 1% of user-weeks
 *   hold, for all points and for karma separately, since karma concentrates
 *   far more;
 * - how many buckets each cap clipped (more candidates than the cap, as the
 *   model counts them, from a second plan with every cap lifted), and how many
 *   merely reached it;
 * - the rung distribution under the provisional ladder over lifetime points,
 *   which is the launch backfill's view, and the rung each earner held 3 and
 *   12 months after their first row, among earners with that much tenure,
 *   which is the view the ladder's targets are set in;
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
  /**
   * Buckets (earner and ISO week) each cap clipped: more candidates than the
   * cap, or for the setter more points. The model's cap-hit counts.
   */
  capHits: Record<CapName, number>;
  /** Buckets whose kept rows reached each cap, clipped or exactly full. */
  capReached: Record<CapName, number>;
  /** Earners per rung over lifetime points (the backfill's view); `none` is under the first floor. */
  rungDistribution: Record<string, number>;
  /** The rung each earner held a fixed time after their first row, among earners with that much tenure. */
  tenure: { months3: TenureRungs; months12: TenureRungs };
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

/** Earners with at least `months` of tenure at the snapshot, and the rungs they held at that point. */
export type TenureRungs = {
  earners: number;
  medianPoints: number | null;
  /** 0 is under the first floor. */
  medianRung: number | null;
  p99Rung: number | null;
};

const CAP_NAMES: readonly CapName[] = ['sendCap', 'strengthCap', 'ratingBundleCap', 'betaCap', 'setterWeeklyCap'];

/** The tenure horizons the ladder's targets name: Rung 2-3 at 3 months, the top 1% at Rung 8+ at 12. */
const TENURE_MONTHS = { months3: 3, months12: 12 } as const;

/** One earner's bucket: rows and points per cap that counts in it. */
type BucketCount = Record<CapName, number> & { bundles: Set<string> };

function emptyBucketCount(): BucketCount {
  return { sendCap: 0, strengthCap: 0, ratingBundleCap: 0, betaCap: 0, setterWeeklyCap: 0, bundles: new Set() };
}

function emptyCapCounts(): Record<CapName, number> {
  return { sendCap: 0, strengthCap: 0, ratingBundleCap: 0, betaCap: 0, setterWeeklyCap: 0 };
}

/** Each (earner, ISO week) bucket's count toward every cap. Month and `none` buckets hold no weekly cap. */
function countBuckets(rows: readonly DesiredRow[]): Map<string, BucketCount> {
  const buckets = new Map<string, BucketCount>();
  for (const row of rows) {
    if (!isIsoWeek(row.bucket)) {
      continue;
    }
    const bucketKey = `${row.userId}\u0000${row.bucket}`;
    const count = buckets.get(bucketKey) ?? emptyBucketCount();
    countTowardCap(count, row);
    buckets.set(bucketKey, count);
  }
  return buckets;
}

function addMonths(at: number, months: number): number {
  const shifted = new Date(at);
  shifted.setUTCMonth(shifted.getUTCMonth() + months);
  return shifted.getTime();
}

/** An earner's first row and their points by each tenure horizon after it. */
type EarnerTenure = { firstEarnedAt: number; months3: number; months12: number };

function tenureOf(rows: readonly DesiredRow[]): EarnerTenure {
  const firstEarnedAt = rows.reduce((first, row) => Math.min(first, row.earnedAt.getTime()), Infinity);
  const pointsBy = (months: number) => {
    const horizon = addMonths(firstEarnedAt, months);
    return rows.reduce((sum, row) => sum + (row.earnedAt.getTime() < horizon ? row.points : 0), 0);
  };
  return { firstEarnedAt, months3: pointsBy(TENURE_MONTHS.months3), months12: pointsBy(TENURE_MONTHS.months12) };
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

export type DryRunAccumulatorOptions = {
  /** The snapshot's time, against which tenure is measured. Defaults to now. */
  asOf?: Date;
};

export type DryRunPageExtras = {
  /** The page's rows planned with every cap lifted: the candidates each cap chose from. */
  uncapped?: readonly DesiredRow[];
};

export function createDryRunAccumulator(options: DryRunAccumulatorOptions = {}) {
  const asOf = (options.asOf ?? new Date()).getTime();
  const lifetimeByEarner = new Map<string, number>();
  const tenureByEarner = new Map<string, EarnerTenure>();
  const weekTotals = new Map<string, { total: number; karma: number }>();
  const capHits = emptyCapCounts();
  const capReached = emptyCapCounts();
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

    // A row's week is its cap bucket: a late rating field counts in its opportunity's week.
    const week = isIsoWeek(row.bucket) ? row.bucket : isoWeek(row.earnedAt);
    const weekKey = `${row.userId}\u0000${week}`;
    const weekTotal = weekTotals.get(weekKey) ?? { total: 0, karma: 0 };
    weekTotal.total += row.points;
    weekTotal.karma += row.category === 'help' ? row.points : 0;
    weekTotals.set(weekKey, weekTotal);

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

  /**
   * Cap hits for one page. A page plans each of its earners whole, so every
   * bucket it names is complete here and never seen again.
   */
  function addCapCounts(desired: readonly DesiredRow[], uncapped: readonly DesiredRow[]): void {
    for (const [bucketKey, count] of countBuckets(desired)) {
      const limits = capLimits(versionAt(isoWeekStart(bucketKey.split('\u0000')[1])).config);
      for (const cap of CAP_NAMES) {
        capReached[cap] += count[cap] >= limits[cap] ? 1 : 0;
      }
    }
    for (const [bucketKey, count] of countBuckets(uncapped)) {
      const limits = capLimits(versionAt(isoWeekStart(bucketKey.split('\u0000')[1])).config);
      for (const cap of CAP_NAMES) {
        capHits[cap] += count[cap] > limits[cap] ? 1 : 0;
      }
    }
  }

  function addTenure(desired: readonly DesiredRow[]): void {
    const rowsByEarner = new Map<string, DesiredRow[]>();
    for (const row of desired) {
      const rows = rowsByEarner.get(row.userId);
      if (rows) {
        rows.push(row);
      } else {
        rowsByEarner.set(row.userId, [row]);
      }
    }
    for (const [userId, rows] of rowsByEarner) {
      tenureByEarner.set(userId, tenureOf(rows));
    }
  }

  function addPage(
    climberCount: number,
    desired: readonly DesiredRow[],
    plan: RowDiffPlan,
    extras: DryRunPageExtras = {},
  ): void {
    pages += 1;
    climbers += climberCount;
    desired.forEach(addRow);
    addCapCounts(desired, extras.uncapped ?? desired);
    addTenure(desired);
    diff.insert += plan.insert.length;
    diff.revoke += plan.revoke.length;
    diff.supersede += plan.supersede.length;
    diff.restore += plan.restore.length;
  }

  function tenureRungs(months: number, pointsOf: (tenure: EarnerTenure) => number): TenureRungs {
    const tenured = [...tenureByEarner.values()].filter((tenure) => addMonths(tenure.firstEarnedAt, months) <= asOf);
    const points = tenured.map(pointsOf).sort((left, right) => left - right);
    const rungs = points.map((value) => rungFor(value).rung ?? 0);
    return {
      earners: tenured.length,
      medianPoints: percentile(points, 0.5),
      medianRung: percentile(rungs, 0.5),
      p99Rung: percentile(rungs, 0.99),
    };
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
      capHits: { ...capHits },
      capReached: { ...capReached },
      rungDistribution,
      tenure: {
        months3: tenureRungs(TENURE_MONTHS.months3, (tenure) => tenure.months3),
        months12: tenureRungs(TENURE_MONTHS.months12, (tenure) => tenure.months12),
      },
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
