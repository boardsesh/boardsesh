import { isUnseen } from '@boardsesh/new-benchmarks';
import type { NewBenchmarkClimb, NewBenchmarkShelf, NewBenchmarkShelfBoard } from '@boardsesh/graphql/operations';

/** Three rows, then See all, like the projects shelf. */
export const NEW_BENCHMARKS_SHELF_ROWS = 3;
/** What the See all list asks for: the server's per-shelf cap. */
export const NEW_BENCHMARKS_LIST_PER_BOARD = 50;

/** Which word the shelf's title uses: Kilter's "Verified", everyone else's "benchmarks", or both. */
export type NewBenchmarksTitleKind = 'verified' | 'benchmark' | 'mixed';

export type NewBenchmarkRow = {
  key: string;
  entry: NewBenchmarkClimb;
  /** 'verified' or 'benchmark', for the row's eyebrow. */
  benchmarkTerm: string;
  /** The board the row opens the climb on: its shelf's lead board. */
  board: NewBenchmarkShelfBoard;
};

export type NewBenchmarksShelfModel = {
  titleKind: NewBenchmarksTitleKind;
  /** At most {@link NEW_BENCHMARKS_SHELF_ROWS}. Never empty. */
  rows: NewBenchmarkRow[];
  /** Every new climb on the shown shelves. */
  totalNew: number;
  /** The one board a single shelf covers, for "N new on your 12x12"; null across several shelves. */
  captionBoard: NewBenchmarkShelfBoard | null;
  /**
   * True when the rows do not hold everything: more climbs than rows, or more
   * than one shelf. Then the shelf ends in See all; otherwise its header offers
   * Mark as seen, so a climber can always clear it.
   */
  showSeeAll: boolean;
  /** The shown shelves, which Mark as seen hides. */
  fitKeys: string[];
};

const termOf = (shelf: NewBenchmarkShelf) => (shelf.benchmarkTerm === 'verified' ? 'verified' : 'benchmark');

/**
 * What the Home shelf draws, or null when it draws nothing: no shelf, every
 * shelf already seen, or no climb on any of them.
 *
 * Several shelves (crew mode on boards that fit differently) share the three
 * rows in turn, the most recently used board first, so each board shows.
 * See all opens the same shelves in full (`buildNewBenchmarksListItems`).
 */
export function buildNewBenchmarksShelf(
  shelves: readonly NewBenchmarkShelf[] | undefined,
  seenAtByFit: (fitKey: string) => string | null,
): NewBenchmarksShelfModel | null {
  if (!shelves) {
    return null;
  }
  const shown = shelves.filter(
    (shelf) =>
      shelf.climbs.length > 0 && shelf.boards.length > 0 && isUnseen(shelf.newestMarkedAt, seenAtByFit(shelf.fitKey)),
  );
  if (shown.length === 0) {
    return null;
  }

  const rows: NewBenchmarkRow[] = [];
  for (let depth = 0; rows.length < NEW_BENCHMARKS_SHELF_ROWS; depth += 1) {
    let added = false;
    for (const shelf of shown) {
      const entry = shelf.climbs[depth];
      if (!entry || rows.length >= NEW_BENCHMARKS_SHELF_ROWS) {
        continue;
      }
      rows.push({
        key: `${shelf.fitKey}\u0000${entry.climb.uuid}\u0000${entry.angle}`,
        entry,
        benchmarkTerm: termOf(shelf),
        board: shelf.boards[0],
      });
      added = true;
    }
    if (!added) {
      break;
    }
  }

  const terms = new Set(shown.map(termOf));
  const resolveTitleKind = () => {
    if (terms.size > 1) {
      return 'mixed' as const;
    }
    if (terms.has('verified')) {
      return 'verified' as const;
    }
    return 'benchmark' as const;
  };
  return {
    titleKind: resolveTitleKind(),
    rows,
    totalNew: shown.reduce((total, shelf) => total + shelf.totalNew, 0),
    captionBoard: shown.length === 1 ? shown[0].boards[0] : null,
    showSeeAll: shown.length > 1 || shown[0].totalNew > NEW_BENCHMARKS_SHELF_ROWS,
    fitKeys: shown.map((shelf) => shelf.fitKey),
  };
}

/**
 * Where a row sits in its shelf's grouped card, worked out once per list so a
 * row never needs the shelf's length to round its corners.
 */
export type NewBenchmarkCardPosition = 'only' | 'first' | 'middle' | 'last';

export type NewBenchmarksListItem =
  | {
      kind: 'header';
      key: string;
      /** The climber's boards on this shelf, the most recently used first. */
      boardNames: string[];
      /** 'verified' or 'benchmark'. */
      benchmarkTerm: string;
      totalNew: number;
    }
  | { kind: 'row'; key: string; row: NewBenchmarkRow; position: NewBenchmarkCardPosition };

function cardPosition(index: number, count: number): NewBenchmarkCardPosition {
  if (count === 1) {
    return 'only';
  }
  if (index === 0) {
    return 'first';
  }
  return index === count - 1 ? 'last' : 'middle';
}

/**
 * The See all list: every shelf with a climb, each a header (its boards, its
 * word, how many are new) and then its climbs in the server's order. The same
 * `newBenchmarksForMe` answer the Home shelf counts, so the two never disagree.
 */
export function buildNewBenchmarksListItems(shelves: readonly NewBenchmarkShelf[]): NewBenchmarksListItem[] {
  const items: NewBenchmarksListItem[] = [];
  for (const shelf of shelves) {
    if (shelf.climbs.length === 0 || shelf.boards.length === 0) {
      continue;
    }
    const benchmarkTerm = termOf(shelf);
    items.push({
      kind: 'header',
      key: `header\u0000${shelf.fitKey}`,
      boardNames: shelf.boards.map((board) => board.name),
      benchmarkTerm,
      totalNew: shelf.totalNew,
    });
    shelf.climbs.forEach((entry, index) => {
      items.push({
        kind: 'row',
        key: `${shelf.fitKey}\u0000${entry.climb.uuid}\u0000${entry.angle}`,
        row: {
          key: `${shelf.fitKey}\u0000${entry.climb.uuid}\u0000${entry.angle}`,
          entry,
          benchmarkTerm,
          board: shelf.boards[0],
        },
        position: cardPosition(index, shelf.climbs.length),
      });
    });
  }
  return items;
}

/** The fits the See all list shows, the ones opening it marks as seen. */
export function listedFitKeys(shelves: readonly NewBenchmarkShelf[]): string[] {
  return shelves.filter((shelf) => shelf.climbs.length > 0 && shelf.boards.length > 0).map((shelf) => shelf.fitKey);
}
