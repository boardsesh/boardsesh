import type { PlaylistScopeCounts } from '@boardsesh/graphql/operations/playlists';
import type { DiscoverScopeWidth } from './discover-scope';

// What Discover offers when the climber's board has few public playlists
// (#8387): a MoonBoard 2024 climber should never land on an empty page. The
// rungs, top to bottom:
//   1. "Made by Boardsesh for {layout}": the playlists Boardsesh builds for the
//      board, when it has some. On a MoonBoard these are most of what there is.
//   2. "1 public playlist here so far."
//   3. "You have N private playlists here" with Make public, when they own some.
//   4. "Widen the search": other layouts of the brand, then every board.
//   5. "Setters on {layout}", which is never empty on a board with climbs.
//
// Only climber-made playlists decide whether the ladder shows: Boardsesh's own
// lists fill the first rung but never hold the ladder back.

/** Below this many community playlists at the current width, the ladder shows. */
export const DISCOVER_LADDER_THRESHOLD = 3;

/** How many other layouts the "Other {brand} sets" row names. */
const NAMED_OTHER_LAYOUTS = 2;

/**
 * Whether the community shelves run short enough for the ladder. Never at "All
 * boards" (there is nothing wider to offer), and never before the shelf's own
 * total is known, so a loading shelf does not flash the ladder.
 */
export function isDiscoverLadderNeeded(width: DiscoverScopeWidth, shelfCount: number | null): boolean {
  return width !== 'all' && shelfCount !== null && shelfCount < DISCOVER_LADDER_THRESHOLD;
}

// Widen rows carry no counts on purpose: `playlistScopeCounts` counts every
// public playlist, while the shelves and Community "See all" leave out
// export-sized lists (over 150 climbs), so a number here could promise more than
// the wider view then shows. The counts only decide whether a row appears.
export type DiscoverWidenRow = { target: 'brand'; layoutIds: number[]; moreLayouts: number } | { target: 'all' };

export type DiscoverLadder = {
  /**
   * Community playlists at the current width, for "1 public playlist here so
   * far.": the shelf's own total, so it matches what the climber sees.
   */
  count: number;
  /** The climber's own private playlists here. 0 hides the Make public card. */
  privatePlaylistCount: number;
  widen: DiscoverWidenRow[];
};

export type DiscoverLadderInput = {
  width: DiscoverScopeWidth;
  /** The community shelf's server total at this width; null until it lands. */
  shelfCount: number | null;
  /** `playlistScopeCounts` for the active board; undefined while loading. */
  counts: PlaylistScopeCounts | null | undefined;
  privatePlaylistCount: number;
  /** The active board's type. A spray wall has no other layouts of its own to widen to. */
  boardType?: string;
};

/** The ladder for the current width, or null when the shelves have enough. */
export function buildDiscoverLadder(input: DiscoverLadderInput): DiscoverLadder | null {
  const { width, shelfCount, counts } = input;
  if (!isDiscoverLadderNeeded(width, shelfCount)) {
    return null;
  }
  const countHere = shelfCount ?? 0;
  const widen: DiscoverWidenRow[] = [];
  // Spray walls: every wall is its own layout, and `otherLayouts` is always empty.
  if (counts && width === 'layout' && input.boardType !== 'spray') {
    const otherCount = counts.boardTypeCount - counts.layoutCount;
    if (otherCount > 0) {
      const layoutIds = counts.otherLayouts.map((layout) => layout.layoutId);
      widen.push({
        target: 'brand',
        layoutIds: layoutIds.slice(0, NAMED_OTHER_LAYOUTS),
        moreLayouts: Math.max(layoutIds.length - NAMED_OTHER_LAYOUTS, 0),
      });
    }
  }
  const resolveScopedCount = () => {
    if (counts) {
      if (width === 'layout') {
        return counts.layoutCount;
      }
      return counts.boardTypeCount;
    }
    return countHere;
  };
  const scopedCount = resolveScopedCount();
  if (counts && counts.allBoardsCount > scopedCount) {
    widen.push({ target: 'all' });
  }
  return {
    count: countHere,
    privatePlaylistCount: Math.max(input.privatePlaylistCount, 0),
    widen,
  };
}

/** Joins two names: "A and B" (`pair`) or "A, B" ahead of more (`series`). */
export type LayoutNameJoiner = (kind: 'pair' | 'series', first: string, second: string) => string;

/**
 * Joins layout names in the app's language: "MoonBoard 2016 and MoonBoard 2024",
 * or "MoonBoard 2016, MoonBoard 2024" when "and 2 more" follows. Built from
 * translated pair templates because Hermes has no `Intl.ListFormat`.
 */
export function joinLayoutNames(names: readonly string[], moreFollow: boolean, join: LayoutNameJoiner): string {
  return names.reduce((joined, name, index) => {
    if (index === 0) {
      return name;
    }
    const closesList = index === names.length - 1 && !moreFollow;
    return join(closesList ? 'pair' : 'series', joined, name);
  }, '');
}
