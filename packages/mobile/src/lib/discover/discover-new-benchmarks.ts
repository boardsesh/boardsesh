import { getBoardCapabilities } from '@boardsesh/board-config';
import type { GeneratedPlaylistKind } from '@boardsesh/graphql/operations/playlists';
import type { CommunityPlaylistsInput } from '@boardsesh/playlists-react';
import { generatedPlaylistDisplay } from './discover-hub-model';
import type { DiscoverScope } from './discover-scope';

// Discover's "New benchmarks" shelf ("New Verified climbs" on Kilter): the
// Boardsesh lists of a layout's newest benchmarks, one per angle, on the
// capsule's width (docs/data/new-benchmarks.md). Pure, so the rules have tests.

/** The kind slug that ends a new-benchmarks list's stored key (`NEW_BENCHMARKS_KIND` in `@boardsesh/db`). */
export const NEW_BENCHMARKS_PLAYLIST_KIND = 'new-benchmarks' satisfies GeneratedPlaylistKind;

/** The kinds "More from Boardsesh" leaves out while this shelf has them. */
export const MORE_FROM_BOARDSESH_EXCLUDED_KINDS: GeneratedPlaylistKind[] = [NEW_BENCHMARKS_PLAYLIST_KIND];

/** A spray wall has no benchmarks, so it never has a new-benchmarks list. */
export function scopeHasNewBenchmarks(scope: Pick<DiscoverScope, 'boardType'>): boolean {
  return scope.boardType !== 'spray';
}

/**
 * The shelf's request. At the default width it carries the board's size, so
 * each card counts only the climbs that fit it and a list with none drops out:
 * a 12x12-only climb never counts for an 8x10 board. Wider, there is no one
 * size; opening a list still trims it to the climber's board.
 */
export function newBenchmarksShelfInput(scope: DiscoverScope, sizeId: number | undefined): CommunityPlaylistsInput {
  return {
    generatedRecommendation: true,
    generatedKind: NEW_BENCHMARKS_PLAYLIST_KIND,
    sortBy: 'recent',
    ...(scope.boardType !== undefined && { boardType: scope.boardType }),
    ...(scope.layoutId !== undefined && { layoutId: scope.layoutId }),
    ...(scope.width === 'layout' && sizeId !== undefined && { sizeId }),
  };
}

/** Which word the board uses for its official list: Kilter's "Verified", everyone else's "benchmark". */
export function newBenchmarksTerm(boardType: string | undefined): 'verified' | 'benchmark' {
  return boardType !== undefined && getBoardCapabilities(boardType).benchmarkTerm === 'verified'
    ? 'verified'
    : 'benchmark';
}

type ShelfList = { name: string; boardType: string; layoutId?: number | null; primaryLayoutId?: number | null };

/**
 * How many lists the shelf asks for at once: one per angle, so a layout's whole
 * set (Kilter has up to 15 angles) and a brand's few layouts fit on the first
 * page, and the climber's own list is there to lead.
 */
export const NEW_BENCHMARKS_SHELF_PAGE_SIZE = 50;

/**
 * The list for the climber's own board (its board type and layout at its
 * angle) first, then the rest in the server's order. Its uuid is the shelf's
 * See all. Layout ids repeat across board types, so the type is compared too.
 */
export function orderNewBenchmarkLists<List extends ShelfList>(
  lists: readonly List[],
  board: { boardType: string; layoutId: number; angle: number } | null | undefined,
): { lists: List[]; ownBoardList: List | null } {
  if (!board) {
    return { lists: [...lists], ownBoardList: null };
  }
  const ownBoardList =
    lists.find(
      (list) =>
        list.boardType === board.boardType &&
        (list.primaryLayoutId ?? list.layoutId) === board.layoutId &&
        generatedPlaylistDisplay(list.name).angle === board.angle,
    ) ?? null;
  if (!ownBoardList) {
    return { lists: [...lists], ownBoardList: null };
  }
  return { lists: [ownBoardList, ...lists.filter((list) => list !== ownBoardList)], ownBoardList };
}

/**
 * A card's title: what follows the list's kind in its name, the board and the
 * angle ("Kilter Board Original @ 40°"). The shelf title already says what the
 * list is.
 */
export function newBenchmarksCardTitle(name: string): string {
  const separator = ' · ';
  const separatorAt = name.indexOf(separator);
  return separatorAt > 0 ? name.slice(separatorAt + separator.length) : name;
}
