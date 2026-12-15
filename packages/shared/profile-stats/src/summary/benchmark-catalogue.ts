import { isSizeScopedBoard } from '@boardsesh/board-config';
import { tickTimeMs } from '../format-tick-time';

// The inputs of benchmark completion (epic #8682): a board's current benchmark
// list, the climber's first send of each benchmark they sent, and the wall each
// layout is counted for. Pure data and pure rules, so the server and a client
// reading local ticks count the same way. See docs/data/benchmark-completion.md.

/**
 * One current benchmark: a climb at one angle on a board's own list. Only real
 * marks (`realBenchmarkCondition`: a number above zero, never NaN) on listed,
 * published, unhidden climbs are entries; the producer filters the rest out.
 */
export type BenchmarkListEntry = {
  climbUuid: string;
  layoutId: number;
  angle: number;
  /** The list's own grade (`benchmark_difficulty`) rounded to a difficulty id, never the crowd grade. */
  difficulty: number;
  /** `board_climbs.compatible_size_ids`. Null when unknown, and on MoonBoard, which has one size. */
  compatibleSizeIds: readonly number[] | null;
  /** `board_climbs.required_set_ids`. Null when unknown: the climb is not known to need a set. */
  requiredSetIds: readonly number[] | null;
};

/**
 * The climber's FIRST send (flash or send) of one climb at one angle, from the
 * ticks the viewer may see. `climbUuid` is the canonical uuid (dedup aliases
 * resolved), so a merged climb is one benchmark. Attempts are never facts.
 */
export type BenchmarkSendFact = {
  /** The tick's own uuid. Breaks ties so no output depends on input order. */
  uuid: string;
  boardType: string;
  climbUuid: string;
  angle: number;
  status: 'flash' | 'send';
  /** `boardsesh_ticks.climbed_at`, read like `ProfileTickFact.climbedAt`. */
  climbedAt: string;
  /** As `ProfileTickFact.dayPrecision`: the tick buckets by its reported day in every zone. */
  dayPrecision: boolean;
  reportingDate: string | null;
  /** `boardsesh_ticks.board_id`: the wall it was logged on, when known. */
  boardId: number | null;
};

/** The size and hold sets one layout is counted for. Null fields test nothing. */
export type BenchmarkBoardFit = {
  sizeId: number | null;
  setIds: readonly number[] | null;
};

/** A board, layout and angle: the unit a benchmark list is counted per. */
export type BenchmarkSetupRef = {
  boardType: string;
  layoutId: number;
  angle: number;
};

/** Key of one benchmark on one board: a climb at an angle. */
export function benchmarkKeyOf(boardType: string, climbUuid: string, angle: number): string {
  return `${boardType}\u0000${climbUuid}\u0000${angle}`;
}

/** Key of one layout of one board, the unit a wall's fit is read for. */
export function benchmarkLayoutKeyOf(boardType: string, layoutId: number): string {
  return `${boardType}\u0000${layoutId}`;
}

export function benchmarkSetupKeyOf(setup: BenchmarkSetupRef): string {
  return `${setup.boardType}\u0000${setup.layoutId}\u0000${setup.angle}`;
}

/**
 * Whether a benchmark can be climbed on a wall: the playlist rule
 * (`playlistBoardScopeConditions`). The size must be one of the climb's sizes on
 * a board with sizes (MoonBoard has one, so it is never tested there), and every
 * set the climb needs must be on the wall. A climb with no recorded sets fits.
 */
export function benchmarkFitsBoard(
  boardType: string,
  entry: BenchmarkListEntry,
  fit: BenchmarkBoardFit | null,
): boolean {
  if (!fit) {
    return true;
  }
  if (fit.sizeId !== null && isSizeScopedBoard(boardType)) {
    if (!entry.compatibleSizeIds || !entry.compatibleSizeIds.includes(fit.sizeId)) {
      return false;
    }
  }
  if (fit.setIds !== null && entry.requiredSetIds) {
    const installed = fit.setIds;
    return entry.requiredSetIds.every((setId) => installed.includes(setId));
  }
  return true;
}

/** One board's list, indexed once per list (a list is reused until its cache entry is replaced). */
export type BenchmarkListIndex = {
  /** By climb and angle. */
  byClimbAngle: ReadonlyMap<string, BenchmarkListEntry>;
  /** Every entry of one layout and angle, keyed `layoutId\0angle`. */
  bySetup: ReadonlyMap<string, readonly BenchmarkListEntry[]>;
};

const indexByList = new WeakMap<readonly BenchmarkListEntry[], BenchmarkListIndex>();

export function indexBenchmarkList(entries: readonly BenchmarkListEntry[]): BenchmarkListIndex {
  const cached = indexByList.get(entries);
  if (cached) {
    return cached;
  }
  const byClimbAngle = new Map<string, BenchmarkListEntry>();
  const bySetup = new Map<string, BenchmarkListEntry[]>();
  for (const entry of entries) {
    byClimbAngle.set(`${entry.climbUuid}\u0000${entry.angle}`, entry);
    const setupKey = `${entry.layoutId}\u0000${entry.angle}`;
    const group = bySetup.get(setupKey);
    if (group) {
      group.push(entry);
    } else {
      bySetup.set(setupKey, [entry]);
    }
  }
  const index = { byClimbAngle, bySetup };
  indexByList.set(entries, index);
  return index;
}

export function benchmarkEntryOf(index: BenchmarkListIndex, climbUuid: string, angle: number) {
  return index.byClimbAngle.get(`${climbUuid}\u0000${angle}`);
}

export function benchmarkSetupEntries(index: BenchmarkListIndex, layoutId: number, angle: number) {
  return index.bySetup.get(`${layoutId}\u0000${angle}`) ?? [];
}

/**
 * The walls each layout should be counted for: per board and layout, the
 * `board_id` that logged the most of the climber's first benchmark sends there,
 * the newest send breaking a tie. Sends with no wall, and sends of climbs that
 * are not on a current list, say nothing. The producer reads the sizes and sets
 * of these walls and hands them back as fits.
 */
export function benchmarkWallsByLayout(
  sends: readonly BenchmarkSendFact[],
  lists: ReadonlyMap<string, readonly BenchmarkListEntry[]>,
): Map<string, number> {
  type Tally = { count: number; latestMs: number };
  const tallies = new Map<string, Map<number, Tally>>();
  for (const send of sends) {
    const list = lists.get(send.boardType);
    if (!list || send.boardId === null) {
      continue;
    }
    const entry = benchmarkEntryOf(indexBenchmarkList(list), send.climbUuid, send.angle);
    if (!entry) {
      continue;
    }
    const layoutKey = benchmarkLayoutKeyOf(send.boardType, entry.layoutId);
    const walls = tallies.get(layoutKey) ?? new Map<number, Tally>();
    tallies.set(layoutKey, walls);
    const tally = walls.get(send.boardId) ?? { count: 0, latestMs: Number.NEGATIVE_INFINITY };
    tally.count += 1;
    tally.latestMs = Math.max(tally.latestMs, parseSendMs(send.climbedAt));
    walls.set(send.boardId, tally);
  }
  const chosen = new Map<string, number>();
  for (const [layoutKey, walls] of tallies) {
    // Most sends, then the newest send, then the lower id: never the Map's insertion order.
    const [best] = [...walls].sort(
      ([leftId, left], [rightId, right]) =>
        right.count - left.count || right.latestMs - left.latestMs || leftId - rightId,
    );
    if (best) {
      chosen.set(layoutKey, best[0]);
    }
  }
  return chosen;
}

/** Epoch ms of a send, NaN-free: an unreadable instant sorts before every real one. */
export function parseSendMs(climbedAt: string): number {
  try {
    const epochMs = tickTimeMs(climbedAt);
    return Number.isNaN(epochMs) ? Number.NEGATIVE_INFINITY : epochMs;
  } catch {
    return Number.NEGATIVE_INFINITY;
  }
}
