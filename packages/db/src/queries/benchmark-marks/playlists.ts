/**
 * The generated "New benchmarks" playlists, as pure functions: one public
 * playlist per (board, layout, angle), holding that layout's newest marks. The
 * nightly job reads the marks and the existing playlists, then writes what
 * {@link planNewBenchmarkPlaylists} returns. See docs/data/new-benchmarks.md.
 */
import { getBoardCapabilities, getBoardLayouts, toBoardName } from '@boardsesh/board-config';
import { boardTypeLabel } from '@boardsesh/board-constants/board-type-labels';

/** `playlists.generated_recommendation` prefix of every new-benchmarks playlist. */
export const NEW_BENCHMARKS_KEY_PREFIX = 'new-benchmarks:';
/** The newest marks a playlist holds. No time cutoff, so a playlist never empties on its own. */
export const NEW_BENCHMARKS_PLAYLIST_SIZE = 100;
/** A playlist is first published once its layout and angle have this many new marks. */
export const NEW_BENCHMARKS_MIN_MARKS = 5;

/** One new (non-baseline, uncleared) mark on a listed climb. */
export type NewBenchmarkMark = {
  boardType: string;
  layoutId: number;
  angle: number;
  climbUuid: string;
  firstMarkedAt: Date;
};

/** A new-benchmarks playlist as it stands, with its climbs in position order. */
export type ExistingNewBenchmarksPlaylist = {
  id: bigint;
  key: string;
  name: string;
  isPublic: boolean;
  climbUuids: readonly string[];
};

export type NewBenchmarksPlaylistWrite = {
  key: string;
  boardType: string;
  layoutId: number;
  angle: number;
  name: string;
  /** Newest first, at most {@link NEW_BENCHMARKS_PLAYLIST_SIZE}. */
  climbUuids: string[];
  /** Every new mark of the layout and angle, before the size cap. */
  markCount: number;
};

export type NewBenchmarksPlaylistPlan = {
  /** Playlists to create, or to rewrite because their climbs or name changed. */
  writes: NewBenchmarksPlaylistWrite[];
  /** Keys whose playlist already matches: nothing to write. */
  unchanged: string[];
  /** Fewer than {@link NEW_BENCHMARKS_MIN_MARKS} marks and no playlist yet. */
  belowMinimum: string[];
  /** Public playlists with no new mark left (every one cleared): unpublish, keep the rows. */
  unpublish: Array<{ id: bigint; key: string }>;
};

export function newBenchmarksPlaylistKey(boardType: string, layoutId: number, angle: number): string {
  return `${NEW_BENCHMARKS_KEY_PREFIX}${boardType}:${layoutId}:${angle}`;
}

/**
 * The board and layout as one label, without saying the brand twice: Aurora
 * layout names mostly lead with it ("Kilter Board Original", "MoonBoard 2016"),
 * some do not ("Original Layout" on Tension, "Summer 2024" on So iLL).
 */
export function boardLayoutLabel(boardType: string, layoutId: number): string {
  const boardName = toBoardName(boardType);
  const layoutName = boardName ? getBoardLayouts(boardName).find((layout) => layout.id === layoutId)?.name : undefined;
  const boardLabel = boardTypeLabel(boardType);
  if (!layoutName) return `${boardLabel} layout ${layoutId}`;
  const lowerLayoutName = layoutName.toLowerCase();
  const namesBoard = lowerLayoutName.includes(boardType) || lowerLayoutName.includes(boardLabel.toLowerCase());
  return namesBoard ? layoutName : `${boardLabel} ${layoutName}`;
}

/**
 * "New Verified climbs · Kilter Board Original @ 40°" on Kilter, "New
 * benchmarks · Tension Board 2 Spray @ 40°" elsewhere: the board's own word for
 * its list (`benchmarkTerm`). It names the list, never claims the maker's
 * endorsement.
 */
export function newBenchmarksPlaylistName(boardType: string, layoutId: number, angle: number): string {
  const title = getBoardCapabilities(boardType).benchmarkTerm === 'verified' ? 'New Verified climbs' : 'New benchmarks';
  return `${title} · ${boardLayoutLabel(boardType, layoutId)} @ ${angle}°`;
}

function sameClimbs(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((climbUuid, index) => climbUuid === right[index]);
}

/**
 * Group the new marks by board, layout and angle, newest first, and decide
 * each playlist's fate.
 *
 * - A group with at least {@link NEW_BENCHMARKS_MIN_MARKS} marks gets a
 *   playlist. An existing playlist keeps being refreshed below that, while it
 *   has any mark at all, so one cleared mark does not hide a list.
 * - A playlist whose name, public flag and climb order already match is left
 *   alone: no nightly rewrite, no sync tombstones for unchanged climbs.
 * - A public playlist whose every mark was cleared is unpublished, not emptied
 *   or deleted.
 */
export function planNewBenchmarkPlaylists(
  marks: readonly NewBenchmarkMark[],
  existing: readonly ExistingNewBenchmarksPlaylist[],
): NewBenchmarksPlaylistPlan {
  const groups = new Map<string, { boardType: string; layoutId: number; angle: number; marks: NewBenchmarkMark[] }>();
  for (const mark of marks) {
    const key = newBenchmarksPlaylistKey(mark.boardType, mark.layoutId, mark.angle);
    const group = groups.get(key) ?? {
      boardType: mark.boardType,
      layoutId: mark.layoutId,
      angle: mark.angle,
      marks: [],
    };
    group.marks.push(mark);
    groups.set(key, group);
  }
  const existingByKey = new Map(existing.map((playlist) => [playlist.key, playlist]));

  const plan: NewBenchmarksPlaylistPlan = { writes: [], unchanged: [], belowMinimum: [], unpublish: [] };
  for (const [key, group] of [...groups].sort(([left], [right]) => left.localeCompare(right))) {
    const current = existingByKey.get(key);
    if (!current && group.marks.length < NEW_BENCHMARKS_MIN_MARKS) {
      plan.belowMinimum.push(key);
      continue;
    }
    const climbUuids = [...group.marks]
      .sort(
        (left, right) =>
          right.firstMarkedAt.getTime() - left.firstMarkedAt.getTime() || left.climbUuid.localeCompare(right.climbUuid),
      )
      .slice(0, NEW_BENCHMARKS_PLAYLIST_SIZE)
      .map((mark) => mark.climbUuid);
    const name = newBenchmarksPlaylistName(group.boardType, group.layoutId, group.angle);
    if (current && current.isPublic && current.name === name && sameClimbs(current.climbUuids, climbUuids)) {
      plan.unchanged.push(key);
      continue;
    }
    plan.writes.push({
      key,
      boardType: group.boardType,
      layoutId: group.layoutId,
      angle: group.angle,
      name,
      climbUuids,
      markCount: group.marks.length,
    });
  }
  for (const playlist of existing) {
    if (!groups.has(playlist.key) && playlist.isPublic) plan.unpublish.push({ id: playlist.id, key: playlist.key });
  }
  return plan;
}
