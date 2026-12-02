import { isUnseen } from '@boardsesh/new-benchmarks';
import type { NewBenchmarkClimb, NewBenchmarkShelf, NewBenchmarkShelfBoard } from '@boardsesh/graphql/operations';

/** Three rows, then See all, like the projects shelf. */
export const NEW_BENCHMARKS_SHELF_ROWS = 3;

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
  /** The playlist See all opens, or null when none is published yet. */
  seeAllPlaylistUuid: string | null;
  /** The shelves See all marks as seen. */
  fitKeys: string[];
};

const termOf = (shelf: NewBenchmarkShelf) => (shelf.benchmarkTerm === 'verified' ? 'verified' : 'benchmark');

/**
 * What the Home shelf draws, or null when it draws nothing: no shelf, every
 * shelf already seen, or no climb on any of them.
 *
 * Several shelves (crew mode on boards that fit differently) share the three
 * rows in turn, the most recently used board first, so each board shows.
 * See all opens the first shown shelf with a published playlist and marks
 * every shown shelf as seen.
 */
export function buildNewBenchmarksShelf(
  shelves: readonly NewBenchmarkShelf[] | undefined,
  seenAtByFit: (fitKey: string) => string | null,
): NewBenchmarksShelfModel | null {
  if (!shelves) return null;
  const shown = shelves.filter(
    (shelf) =>
      shelf.climbs.length > 0 && shelf.boards.length > 0 && isUnseen(shelf.newestMarkedAt, seenAtByFit(shelf.fitKey)),
  );
  if (shown.length === 0) return null;

  const rows: NewBenchmarkRow[] = [];
  for (let depth = 0; rows.length < NEW_BENCHMARKS_SHELF_ROWS; depth += 1) {
    let added = false;
    for (const shelf of shown) {
      const entry = shelf.climbs[depth];
      if (!entry || rows.length >= NEW_BENCHMARKS_SHELF_ROWS) continue;
      rows.push({
        key: `${shelf.fitKey}\u0000${entry.climb.uuid}\u0000${entry.angle}`,
        entry,
        benchmarkTerm: termOf(shelf),
        board: shelf.boards[0],
      });
      added = true;
    }
    if (!added) break;
  }

  const terms = new Set(shown.map(termOf));
  return {
    titleKind: terms.size > 1 ? 'mixed' : terms.has('verified') ? 'verified' : 'benchmark',
    rows,
    totalNew: shown.reduce((total, shelf) => total + shelf.totalNew, 0),
    captionBoard: shown.length === 1 ? shown[0].boards[0] : null,
    seeAllPlaylistUuid: shown.find((shelf) => shelf.playlistUuid)?.playlistUuid ?? null,
    fitKeys: shown.map((shelf) => shelf.fitKey),
  };
}
