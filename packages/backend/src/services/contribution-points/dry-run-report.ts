/**
 * What a dry-run rebuild reports (#8409, plan section 2 decision 2, 5.3
 * "Farming budget" and 5.8): the numbers the owner tunes the ladder and the
 * prices against. Pure: the dry run feeds it each page's desired rows and
 * diff, and it keeps only per-earner and per-setter sums, never a row.
 *
 * The report carries counts and shares only, never an id, so it can go to a
 * log or a terminal as it is.
 */
import { rungFor, type DesiredRow, type RowDiffPlan } from '@boardsesh/contribution-points';

/** Setters need more than this many distinct senders before their top-3 share means anything. */
export const TOP_SENDER_COUNT = 3;

/** A share at or above this from a setter's top three senders is worth a look for rings. */
export const CONCENTRATED_SHARE = 0.8;

export type DistributionSummary = { count: number; p50: number | null; p90: number | null; max: number | null };

export type DryRunReport = {
  climbers: number;
  pages: number;
  earners: number;
  rowsByKind: Record<string, { rows: number; points: number }>;
  /** Earners per rung; `none` is under the first rung's 10 points. */
  rungDistribution: Record<string, number>;
  /** Setters with at least one setting row (another climber sent their climb). */
  settersWithOutsideSends: { count: number; medianRung: number | null; topPercentRung: number | null };
  /** Each setter's share of setting points from their top three senders. */
  topSenderShare: DistributionSummary & {
    /** Setters with three or fewer senders, whose share is 1 by construction. */
    settersWithFewSenders: number;
    concentratedSetters: number;
  };
  /** Rows that carry a place (setting and help rows), and how many of those name a gym or a board. */
  place: { rowsWithPlace: number; gymShare: number | null; boardShare: number | null };
  /** What a real rebuild would write against today's ledger. */
  diff: { insert: number; revoke: number; supersede: number; restore: number; supersededRate: number | null };
};

function percentile(sorted: readonly number[], fraction: number): number | null {
  if (sorted.length === 0) {
    return null;
  }
  return sorted[Math.min(sorted.length - 1, Math.floor(fraction * sorted.length))];
}

export function summarise(values: readonly number[]): DistributionSummary {
  const sorted = [...values].sort((left, right) => left - right);
  return {
    count: sorted.length,
    p50: percentile(sorted, 0.5),
    p90: percentile(sorted, 0.9),
    max: sorted.length > 0 ? sorted[sorted.length - 1] : null,
  };
}

function share(part: number, whole: number): number | null {
  return whole === 0 ? null : part / whole;
}

export function createDryRunAccumulator() {
  const lifetimeByEarner = new Map<string, number>();
  const settingBySetter = new Map<string, Map<string, number>>();
  const rowsByKind: DryRunReport['rowsByKind'] = {};
  const place = { rowsWithPlace: 0, withGym: 0, withBoard: 0 };
  const diff = { insert: 0, revoke: 0, supersede: 0, restore: 0 };
  let climbers = 0;
  let pages = 0;

  function addPage(climberCount: number, desired: readonly DesiredRow[], plan: RowDiffPlan): void {
    pages += 1;
    climbers += climberCount;
    for (const row of desired) {
      lifetimeByEarner.set(row.userId, (lifetimeByEarner.get(row.userId) ?? 0) + row.points);
      const kindTotals = rowsByKind[row.kind] ?? { rows: 0, points: 0 };
      kindTotals.rows += 1;
      kindTotals.points += row.points;
      rowsByKind[row.kind] = kindTotals;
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
    diff.insert += plan.insert.length;
    diff.revoke += plan.revoke.length;
    diff.supersede += plan.supersede.length;
    diff.restore += plan.restore.length;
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
      climbers,
      pages,
      earners: lifetimeByEarner.size,
      rowsByKind,
      rungDistribution,
      settersWithOutsideSends: {
        count: setterRungs.length,
        medianRung: percentile(setterRungs, 0.5),
        topPercentRung: percentile(setterRungs, 0.99),
      },
      topSenderShare: {
        ...summarise(shares),
        settersWithFewSenders,
        concentratedSetters: shares.filter((value) => value >= CONCENTRATED_SHARE).length,
      },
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
