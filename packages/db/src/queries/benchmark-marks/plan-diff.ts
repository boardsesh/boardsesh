/**
 * The new-benchmarks diff, as a pure function: given one board's current real
 * benchmarks and its `board_benchmark_marks` rows for one list, decide what to
 * insert, clear and relist. The nightly job reads both sides, calls this and
 * writes the plan. Rules and their reasons: docs/data/new-benchmarks.md.
 */

/** A climb-angle on a benchmark list. `angle` is null only for an angle-less list. */
export type BenchmarkMarkKey = { climbUuid: string; angle: number | null };

/** A real benchmark today. `layoutId` is null when the climb row has not arrived yet. */
export type CurrentBenchmarkMark = BenchmarkMarkKey & { layoutId: number | null };

/** An existing ledger row. */
export type LedgerBenchmarkMark = BenchmarkMarkKey & {
  id: number;
  firstMarkedAt: Date;
  clearedAt: Date | null;
  isBaseline: boolean;
};

/**
 * What the stats history says about a mark on a seeded board's first run.
 * - `first-snapshot`: already a benchmark in the board's first snapshot, so its
 *   real date is unknown. Stored as baseline.
 * - `dated`: first seen as a real benchmark in a later snapshot. Stored as new,
 *   dated then.
 * A mark with no seed at all is in no snapshot yet: new, dated now.
 */
export type BenchmarkMarkSeed = { kind: 'first-snapshot' | 'dated'; at: Date };

export type PlanBenchmarkMarkDiffInput = {
  current: readonly CurrentBenchmarkMark[];
  ledger: readonly LedgerBenchmarkMark[];
  now: Date;
  /**
   * History seeds, read only on a seeded board's first run (no ledger rows).
   * Undefined on a first run makes every current mark baseline; ignored once
   * the board has ledger rows.
   */
  seeds?: ReadonlyMap<string, BenchmarkMarkSeed>;
};

export type PlannedBenchmarkMarkInsert = BenchmarkMarkKey & { firstMarkedAt: Date; isBaseline: boolean };

/** One group of new marks big enough to look like churn, stored as baseline instead. */
export type BenchmarkMarkBreakerTrip = {
  layoutId: number | null;
  /** UTC calendar day the group's marks are dated, `YYYY-MM-DD`. */
  day: string;
  count: number;
  threshold: number;
};

export type BenchmarkMarkDiffPlan = {
  firstRun: boolean;
  inserts: PlannedBenchmarkMarkInsert[];
  /** Ledger rows on the list that are gone today: set `cleared_at`. */
  clearIds: number[];
  /** Cleared ledger rows back on the list: clear `cleared_at`, keep `first_marked_at`. */
  relistIds: number[];
  breakerTrips: BenchmarkMarkBreakerTrip[];
};

/** A run may add this many new marks to one layout on one day before the breaker trips… */
export const BENCHMARK_BREAKER_MIN_MARKS = 200;
/** …or this share of the layout's current marks, whichever is larger. */
export const BENCHMARK_BREAKER_LAYOUT_SHARE = 0.05;

/** The map key for a climb-angle. A NUL separator cannot appear in a uuid. */
export function benchmarkMarkKey(mark: BenchmarkMarkKey): string {
  return `${mark.climbUuid}\u0000${mark.angle ?? ''}`;
}

/** The breaker's limit for a layout with `layoutMarkCount` current marks. */
export function benchmarkBreakerThreshold(layoutMarkCount: number): number {
  return Math.max(BENCHMARK_BREAKER_MIN_MARKS, Math.ceil(layoutMarkCount * BENCHMARK_BREAKER_LAYOUT_SHARE));
}

function utcDay(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function insertFor(
  mark: CurrentBenchmarkMark,
  firstRun: boolean,
  now: Date,
  seeds: ReadonlyMap<string, BenchmarkMarkSeed> | undefined,
): PlannedBenchmarkMarkInsert {
  const key = { climbUuid: mark.climbUuid, angle: mark.angle };
  if (!firstRun) return { ...key, firstMarkedAt: now, isBaseline: false };
  if (!seeds) return { ...key, firstMarkedAt: now, isBaseline: true };
  const seed = seeds.get(benchmarkMarkKey(mark));
  if (!seed) return { ...key, firstMarkedAt: now, isBaseline: false };
  return { ...key, firstMarkedAt: seed.at, isBaseline: seed.kind === 'first-snapshot' };
}

/**
 * Plan one board's diff for one list.
 *
 * - First run (no ledger rows): every current mark is inserted as baseline,
 *   unless `seeds` dates it (see {@link BenchmarkMarkSeed}).
 * - Later runs: a mark not in the ledger is new, dated `now`; a ledger row
 *   whose mark is gone is cleared; a cleared row whose mark is back is relisted.
 * - Circuit breaker: new (non-baseline) marks are grouped by layout and by the
 *   UTC day they are dated. A group larger than
 *   {@link benchmarkBreakerThreshold} of its layout's current marks is stored as
 *   baseline and reported in `breakerTrips`.
 *
 * Re-running with the ledger the plan produced yields an empty plan.
 */
export function planBenchmarkMarkDiff({
  current,
  ledger,
  now,
  seeds,
}: PlanBenchmarkMarkDiffInput): BenchmarkMarkDiffPlan {
  const firstRun = ledger.length === 0;
  const currentByKey = new Map<string, CurrentBenchmarkMark>();
  for (const mark of current) currentByKey.set(benchmarkMarkKey(mark), mark);
  const ledgerByKey = new Map<string, LedgerBenchmarkMark>();
  for (const row of ledger) ledgerByKey.set(benchmarkMarkKey(row), row);

  const clearIds: number[] = [];
  const relistIds: number[] = [];
  for (const [key, row] of ledgerByKey) {
    const onListToday = currentByKey.has(key);
    if (row.clearedAt === null && !onListToday) clearIds.push(row.id);
    if (row.clearedAt !== null && onListToday) relistIds.push(row.id);
  }

  const layoutMarkCounts = new Map<number | null, number>();
  for (const mark of currentByKey.values()) {
    layoutMarkCounts.set(mark.layoutId, (layoutMarkCounts.get(mark.layoutId) ?? 0) + 1);
  }

  const inserts: PlannedBenchmarkMarkInsert[] = [];
  const newMarkGroups = new Map<
    string,
    { layoutId: number | null; day: string; inserts: PlannedBenchmarkMarkInsert[] }
  >();
  for (const [key, mark] of currentByKey) {
    if (ledgerByKey.has(key)) continue;
    const planned = insertFor(mark, firstRun, now, seeds);
    inserts.push(planned);
    if (planned.isBaseline) continue;
    const day = utcDay(planned.firstMarkedAt);
    const groupKey = `${mark.layoutId ?? ''}\u0000${day}`;
    const group = newMarkGroups.get(groupKey) ?? { layoutId: mark.layoutId, day, inserts: [] };
    group.inserts.push(planned);
    newMarkGroups.set(groupKey, group);
  }

  const breakerTrips: BenchmarkMarkBreakerTrip[] = [];
  for (const group of newMarkGroups.values()) {
    const threshold = benchmarkBreakerThreshold(layoutMarkCounts.get(group.layoutId) ?? 0);
    if (group.inserts.length <= threshold) continue;
    for (const planned of group.inserts) planned.isBaseline = true;
    breakerTrips.push({ layoutId: group.layoutId, day: group.day, count: group.inserts.length, threshold });
  }

  return { firstRun, inserts, clearIds, relistIds, breakerTrips };
}
