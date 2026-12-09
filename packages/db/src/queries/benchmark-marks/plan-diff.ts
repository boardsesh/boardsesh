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

/** An existing ledger row, with its climb's layout (null when the climb row is gone). */
export type LedgerBenchmarkMark = BenchmarkMarkKey & {
  id: number;
  layoutId: number | null;
  firstMarkedAt: Date;
  clearedAt: Date | null;
  isBaseline: boolean;
};

/** A `board_climb_aliases` row: `aliasUuid` was merged into `canonicalUuid`. */
export type BenchmarkClimbAlias = { aliasUuid: string; canonicalUuid: string };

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
  /**
   * Alias rows whose canonical climb gained a mark this run. A new mark on a
   * canonical climb whose alias source has a ledger row at the same angle is a
   * move: it inherits the source's `first_marked_at` and `is_baseline`. The
   * churn guard reads them too.
   */
  aliases?: readonly BenchmarkClimbAlias[];
};

export type PlannedBenchmarkMarkInsert = BenchmarkMarkKey & { firstMarkedAt: Date; isBaseline: boolean };

/**
 * One group of new marks stored as baseline instead of new, and why.
 * - `layout`: one layout's marks on one day passed {@link benchmarkBreakerThreshold}.
 * - `board`: the whole board's marks on one day passed it, counted over the board.
 * - `churn`: one layout added about as many alias-linked marks as it cleared.
 */
export type BenchmarkMarkBreakerTrip =
  | { reason: 'layout'; layoutId: number | null; day: string; count: number; threshold: number }
  | { reason: 'board'; day: string; count: number; threshold: number }
  | { reason: 'churn'; layoutId: number | null; day: string; count: number; clears: number };

export type BenchmarkMarkDiffPlan = {
  firstRun: boolean;
  inserts: PlannedBenchmarkMarkInsert[];
  /** Ledger rows on the list that are gone today: set `cleared_at`. */
  clearIds: number[];
  /** Cleared ledger rows back on the list: clear `cleared_at`, keep `first_marked_at`. */
  relistIds: number[];
  /** The inserts (also in `inserts`) that are an alias source's mark moved to its canonical climb. */
  moves: PlannedBenchmarkMarkInsert[];
  breakerTrips: BenchmarkMarkBreakerTrip[];
};

/** A run may add this many new marks to one layout, or one board, on one day before the breaker trips… */
export const BENCHMARK_BREAKER_MIN_MARKS = 200;
/** …or this share of the layout's (or board's) current marks, whichever is larger. */
export const BENCHMARK_BREAKER_LAYOUT_SHARE = 0.05;
/** A layout's alias-linked adds and clears both above this many… */
export const BENCHMARK_CHURN_MIN_MARKS = 20;
/** …and within this share of each other are a re-import, not a release. */
export const BENCHMARK_CHURN_TOLERANCE = 0.1;

/** The map key for a climb-angle. A NUL separator cannot appear in a uuid. */
export function benchmarkMarkKey(mark: BenchmarkMarkKey): string {
  return `${mark.climbUuid}\u0000${mark.angle ?? ''}`;
}

/** The breaker's limit for a layout, or a board, with `markCount` current marks. */
export function benchmarkBreakerThreshold(markCount: number): number {
  return Math.max(BENCHMARK_BREAKER_MIN_MARKS, Math.ceil(markCount * BENCHMARK_BREAKER_LAYOUT_SHARE));
}

/** True when a layout's alias-linked adds and clears in one run look like a re-import. */
export function isBenchmarkChurn(adds: number, clears: number): boolean {
  if (adds <= BENCHMARK_CHURN_MIN_MARKS || clears <= BENCHMARK_CHURN_MIN_MARKS) {
    return false;
  }
  return Math.abs(adds - clears) <= BENCHMARK_CHURN_TOLERANCE * Math.max(adds, clears);
}

function utcDay(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/** Alias matching ignores case: Kilter stores alias uuids in more than one casing. */
function lowerMarkKey(climbUuid: string, angle: number | null): string {
  return benchmarkMarkKey({ climbUuid: climbUuid.toLowerCase(), angle });
}

function insertFor(
  mark: CurrentBenchmarkMark,
  firstRun: boolean,
  now: Date,
  seeds: ReadonlyMap<string, BenchmarkMarkSeed> | undefined,
): PlannedBenchmarkMarkInsert {
  const key = { climbUuid: mark.climbUuid, angle: mark.angle };
  if (!firstRun) {
    return { ...key, firstMarkedAt: now, isBaseline: false };
  }
  if (!seeds) {
    return { ...key, firstMarkedAt: now, isBaseline: true };
  }
  const seed = seeds.get(benchmarkMarkKey(mark));
  if (!seed) {
    return { ...key, firstMarkedAt: now, isBaseline: false };
  }
  return { ...key, firstMarkedAt: seed.at, isBaseline: seed.kind === 'first-snapshot' };
}

/** The oldest ledger row of the mark's alias sources at its angle, if any. */
function aliasSourceFor(
  mark: CurrentBenchmarkMark,
  sourcesByCanonical: ReadonlyMap<string, readonly string[]>,
  ledgerByLowerKey: ReadonlyMap<string, LedgerBenchmarkMark>,
): LedgerBenchmarkMark | undefined {
  let oldest: LedgerBenchmarkMark | undefined;
  for (const aliasUuid of sourcesByCanonical.get(mark.climbUuid.toLowerCase()) ?? []) {
    const row = ledgerByLowerKey.get(lowerMarkKey(aliasUuid, mark.angle));
    if (!row) {
      continue;
    }
    const older =
      !oldest ||
      row.firstMarkedAt.getTime() < oldest.firstMarkedAt.getTime() ||
      (row.firstMarkedAt.getTime() === oldest.firstMarkedAt.getTime() && row.isBaseline && !oldest.isBaseline);
    if (older) {
      oldest = row;
    }
  }
  return oldest;
}

type NewMark = {
  layoutId: number | null;
  day: string;
  planned: PlannedBenchmarkMarkInsert;
  /** The climb is the canonical of an alias whose source lost a mark this run. */
  aliasLinked: boolean;
};

/** Group the marks still new by `keyOf`, in first-seen order. */
function groupNewMarks(marks: readonly NewMark[], keyOf: (mark: NewMark) => string): NewMark[][] {
  const groups = new Map<string, NewMark[]>();
  for (const mark of marks) {
    if (mark.planned.isBaseline) {
      continue;
    }
    const key = keyOf(mark);
    const group = groups.get(key) ?? [];
    group.push(mark);
    groups.set(key, group);
  }
  return [...groups.values()];
}

function storeAsBaseline(group: readonly NewMark[]): void {
  for (const mark of group) {
    mark.planned.isBaseline = true;
  }
}

/**
 * Plan one board's diff for one list.
 *
 * - First run (no ledger rows): every current mark is inserted as baseline,
 *   unless `seeds` dates it (see {@link BenchmarkMarkSeed}).
 * - Later runs: a mark not in the ledger is new, dated `now`; a ledger row
 *   whose mark is gone is cleared; a cleared row whose mark is back is relisted.
 * - Alias moves (later runs): a new mark on a canonical climb whose alias
 *   source has a ledger row at the same angle inherits that row's
 *   `first_marked_at` and `is_baseline`. The source row is cleared as usual.
 *   Moves never count toward the guards below.
 * - Guards, in order, each over the marks the earlier ones left new:
 *   1. Churn (later runs): only marks tied together by `aliases` count. An add
 *      is alias-linked when its climb is the canonical of an alias whose source
 *      lost a mark this run (at another angle, or it would be a move); a clear
 *      is alias-linked when its climb is such a source. A layout whose linked
 *      adds and clears are both above {@link BENCHMARK_CHURN_MIN_MARKS} and
 *      within {@link BENCHMARK_CHURN_TOLERANCE} of each other stores the linked
 *      adds as baseline. Unlinked adds and clears never trip it, so a real
 *      batch that happens to land beside an unrelated clear-out stays new.
 *   2. Layout breaker: new marks grouped by layout and UTC day; a group above
 *      {@link benchmarkBreakerThreshold} of the layout's current marks is
 *      baseline.
 *   3. Board breaker: the same limit, over all of the board's layouts per UTC
 *      day against the board's current marks.
 *   Each guard that fires is reported in `breakerTrips`.
 *
 * Re-running with the ledger the plan produced yields an empty plan.
 */
export function planBenchmarkMarkDiff({
  current,
  ledger,
  now,
  seeds,
  aliases = [],
}: PlanBenchmarkMarkDiffInput): BenchmarkMarkDiffPlan {
  const firstRun = ledger.length === 0;
  const currentByKey = new Map<string, CurrentBenchmarkMark>();
  for (const mark of current) {
    currentByKey.set(benchmarkMarkKey(mark), mark);
  }
  const ledgerByKey = new Map<string, LedgerBenchmarkMark>();
  const ledgerByLowerKey = new Map<string, LedgerBenchmarkMark>();
  for (const row of ledger) {
    ledgerByKey.set(benchmarkMarkKey(row), row);
    ledgerByLowerKey.set(lowerMarkKey(row.climbUuid, row.angle), row);
  }
  const sourcesByCanonical = new Map<string, string[]>();
  for (const { aliasUuid, canonicalUuid } of aliases) {
    const canonical = canonicalUuid.toLowerCase();
    if (aliasUuid.toLowerCase() === canonical) {
      continue;
    }
    sourcesByCanonical.set(canonical, [...(sourcesByCanonical.get(canonical) ?? []), aliasUuid]);
  }

  const clearRows: LedgerBenchmarkMark[] = [];
  const relistIds: number[] = [];
  for (const [key, row] of ledgerByKey) {
    const onListToday = currentByKey.has(key);
    if (row.clearedAt === null && !onListToday) {
      clearRows.push(row);
    }
    if (row.clearedAt !== null && onListToday) {
      relistIds.push(row.id);
    }
  }

  const clearedLowerUuids = new Set(clearRows.map((row) => row.climbUuid.toLowerCase()));
  const linkedSourceUuids = new Set<string>();
  const inserts: PlannedBenchmarkMarkInsert[] = [];
  const newMarks: NewMark[] = [];
  const movedSourceIds = new Set<number>();
  const moves: PlannedBenchmarkMarkInsert[] = [];
  for (const [key, mark] of currentByKey) {
    if (ledgerByKey.has(key)) {
      continue;
    }
    const source = firstRun ? undefined : aliasSourceFor(mark, sourcesByCanonical, ledgerByLowerKey);
    if (source) {
      movedSourceIds.add(source.id);
      const moved = {
        climbUuid: mark.climbUuid,
        angle: mark.angle,
        firstMarkedAt: source.firstMarkedAt,
        isBaseline: source.isBaseline,
      };
      inserts.push(moved);
      moves.push(moved);
      continue;
    }
    const planned = insertFor(mark, firstRun, now, seeds);
    inserts.push(planned);
    if (planned.isBaseline) {
      continue;
    }
    const clearedSources = (sourcesByCanonical.get(mark.climbUuid.toLowerCase()) ?? []).filter((aliasUuid) =>
      clearedLowerUuids.has(aliasUuid.toLowerCase()),
    );
    for (const aliasUuid of clearedSources) {
      linkedSourceUuids.add(aliasUuid.toLowerCase());
    }
    newMarks.push({
      layoutId: mark.layoutId,
      day: utcDay(planned.firstMarkedAt),
      planned,
      aliasLinked: clearedSources.length > 0,
    });
  }

  const breakerTrips: BenchmarkMarkBreakerTrip[] = [];

  if (!firstRun && linkedSourceUuids.size > 0) {
    const clearsByLayout = new Map<number | null, number>();
    for (const row of clearRows) {
      if (movedSourceIds.has(row.id) || !linkedSourceUuids.has(row.climbUuid.toLowerCase())) {
        continue;
      }
      clearsByLayout.set(row.layoutId, (clearsByLayout.get(row.layoutId) ?? 0) + 1);
    }
    const linkedAdds = newMarks.filter((mark) => mark.aliasLinked);
    for (const group of groupNewMarks(linkedAdds, (mark) => `${mark.layoutId ?? ''}`)) {
      const clears = clearsByLayout.get(group[0].layoutId) ?? 0;
      if (!isBenchmarkChurn(group.length, clears)) {
        continue;
      }
      storeAsBaseline(group);
      breakerTrips.push({
        reason: 'churn',
        layoutId: group[0].layoutId,
        day: group[0].day,
        count: group.length,
        clears,
      });
    }
  }

  const layoutMarkCounts = new Map<number | null, number>();
  for (const mark of currentByKey.values()) {
    layoutMarkCounts.set(mark.layoutId, (layoutMarkCounts.get(mark.layoutId) ?? 0) + 1);
  }
  for (const group of groupNewMarks(newMarks, (mark) => `${mark.layoutId ?? ''}\u0000${mark.day}`)) {
    const threshold = benchmarkBreakerThreshold(layoutMarkCounts.get(group[0].layoutId) ?? 0);
    if (group.length <= threshold) {
      continue;
    }
    storeAsBaseline(group);
    breakerTrips.push({
      reason: 'layout',
      layoutId: group[0].layoutId,
      day: group[0].day,
      count: group.length,
      threshold,
    });
  }

  const boardThreshold = benchmarkBreakerThreshold(currentByKey.size);
  for (const group of groupNewMarks(newMarks, (mark) => mark.day)) {
    if (group.length <= boardThreshold) {
      continue;
    }
    storeAsBaseline(group);
    breakerTrips.push({ reason: 'board', day: group[0].day, count: group.length, threshold: boardThreshold });
  }

  return {
    firstRun,
    inserts,
    clearIds: clearRows.map((row) => row.id),
    relistIds,
    moves,
    breakerTrips,
  };
}
