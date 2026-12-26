// Editing the cached pages of a smart list the climber keeps by hand: Liked
// climbs and Climb later. No request here; the writes and the refetches are the
// caller's.

import type { InfiniteData, QueryClient, QueryKey } from '@tanstack/react-query';
import type { SmartPlaylistResult, SmartPlaylistType } from '@boardsesh/graphql/operations/playlists';

/**
 * The smart lists a climber takes climbs off by hand, so a row has to go, and
 * come back, the moment it is tapped.
 */
export type HandKeptSmartList = Extract<SmartPlaylistType, 'LIKED_CLIMBS' | 'CLIMB_LATER'>;

/** The key prefix every view of one of those lists is cached under (any user, board, view). */
export const smartListKeyPrefix = (type: HandKeptSmartList): QueryKey => ['smartPlaylist', type];

const rowKey = (type: HandKeptSmartList, climbUuid: string) => `${type}:${climbUuid}`;

type SmartPlaylistClimb = SmartPlaylistResult['climbs'][number];

/** Where a climb sat in one cached view, so a rollback or a second tap can put it back. */
type RemovedRow = { queryKey: QueryKey; pageIndex: number; climbIndex: number; climb: SmartPlaylistClimb };

/**
 * The rows each removal took out, per query client, list and climb. Kept until
 * the climb is put back (a failed un-like, a like again, Undo) so neither needs
 * the network to show it: a refetch can fail for the same reason the un-like did.
 * A confirmed removal keeps its entry too, because a queued re-like has no
 * refetch to bring the row back. Only the most recent climbs are kept.
 */
const removedRows = new WeakMap<QueryClient, Map<string, RemovedRow[]>>();

/** How many removed climbs keep their rows, over both lists; the oldest goes first. */
export const MAX_REMEMBERED_REMOVED_CLIMBS = 50;

function removedRowsFor(queryClient: QueryClient): Map<string, RemovedRow[]> {
  let rows = removedRows.get(queryClient);
  if (!rows) {
    rows = new Map();
    removedRows.set(queryClient, rows);
  }
  return rows;
}

/**
 * One page with every list-wide count moved by `delta`: the total the rows
 * page by, the header's `meta.climbCount`, and a filtering view's
 * `unfilteredCount` (null on a plain view, and kept null). Each page carries
 * all three, and the screen reads them off page one, so every page moves once
 * even when the climb sat on a later page. Never below zero (#7024).
 */
function shiftListCounts(page: SmartPlaylistResult, delta: number): SmartPlaylistResult {
  const shift = (count: number) => Math.max(0, count + delta);
  return {
    ...page,
    totalCount: shift(page.totalCount),
    // A response without meta (an older test double) stays without one.
    ...(page.meta ? { meta: { ...page.meta, climbCount: shift(page.meta.climbCount) } } : {}),
    ...(page.unfilteredCount == null ? {} : { unfilteredCount: shift(page.unfilteredCount) }),
  };
}

/**
 * Drops one climb, and one from each list-wide count, from every cached page of
 * the list, so an un-like shows the moment it is tapped and a Play started
 * right after drains a list without it. No request: the cached pages are edited
 * in place (#5304). The removed rows are kept for `restoreClimbToSmartList`.
 */
export function removeClimbFromSmartList(queryClient: QueryClient, type: HandKeptSmartList, climbUuid: string): void {
  const removed: RemovedRow[] = [];
  for (const [queryKey, cached] of queryClient.getQueriesData<InfiniteData<SmartPlaylistResult>>({
    queryKey: smartListKeyPrefix(type),
  })) {
    if (!cached) {
      continue;
    }
    for (const [pageIndex, page] of cached.pages.entries()) {
      const climbIndex = page.climbs.findIndex((climb) => climb.uuid === climbUuid);
      if (climbIndex === -1) {
        continue;
      }
      removed.push({ queryKey, pageIndex, climbIndex, climb: page.climbs[climbIndex] });
      // The counts drop with the row, so the header never says "1 climb" over an
      // empty list while the removal waits offline (#7024).
      queryClient.setQueryData<InfiniteData<SmartPlaylistResult>>(queryKey, (current) =>
        current
          ? {
              ...current,
              pages: current.pages.map((cachedPage) => ({
                ...shiftListCounts(cachedPage, -1),
                climbs: cachedPage.climbs.filter((climb) => climb.uuid !== climbUuid),
              })),
            }
          : current,
      );
      break;
    }
  }
  if (removed.length === 0) {
    return;
  }
  const rowsByClimb = removedRowsFor(queryClient);
  // Re-insert so the Map's order is oldest first, then drop past the cap.
  rowsByClimb.delete(rowKey(type, climbUuid));
  rowsByClimb.set(rowKey(type, climbUuid), removed);
  for (const oldestKey of rowsByClimb.keys()) {
    if (rowsByClimb.size <= MAX_REMEMBERED_REMOVED_CLIMBS) {
      break;
    }
    rowsByClimb.delete(oldestKey);
  }
}

/**
 * Puts a climb `removeClimbFromSmartList` took out back where it was, in every
 * cached view that is still there and does not hold it again. Used when the
 * removal fails and when the climb is liked or saved again, so the row returns
 * without a request. False when nothing was removed for the climb.
 */
export function restoreClimbToSmartList(queryClient: QueryClient, type: HandKeptSmartList, climbUuid: string): boolean {
  const rowsByClimb = removedRows.get(queryClient);
  const removed = rowsByClimb?.get(rowKey(type, climbUuid));
  if (!rowsByClimb || !removed) {
    return false;
  }
  rowsByClimb.delete(rowKey(type, climbUuid));
  for (const { queryKey, pageIndex, climbIndex, climb } of removed) {
    queryClient.setQueryData<InfiniteData<SmartPlaylistResult>>(queryKey, (cached) => {
      if (!cached || cached.pages.length === 0) {
        return cached;
      }
      if (cached.pages.some((page) => page.climbs.some((cachedClimb) => cachedClimb.uuid === climbUuid))) {
        return cached;
      }
      const targetPage = Math.min(pageIndex, cached.pages.length - 1);
      return {
        ...cached,
        pages: cached.pages.map((page, index) => {
          const climbs =
            index === targetPage
              ? [...page.climbs.slice(0, climbIndex), climb, ...page.climbs.slice(climbIndex)]
              : page.climbs;
          return { ...shiftListCounts(page, 1), climbs };
        }),
      };
    });
  }
  return true;
}

/**
 * Drops many climbs at once from every cached page of the list, and what was kept
 * of them for a restore: none of them may come back. One edit per cached view,
 * whatever the number of climbs. The caller invalidates the key as well, so the
 * server has the last word.
 */
export function removeClimbsFromSmartList(
  queryClient: QueryClient,
  type: HandKeptSmartList,
  climbUuids: ReadonlySet<string>,
): void {
  const rowsByClimb = removedRowsFor(queryClient);
  for (const climbUuid of climbUuids) {
    rowsByClimb.delete(rowKey(type, climbUuid));
  }
  queryClient.setQueriesData<InfiniteData<SmartPlaylistResult>>({ queryKey: smartListKeyPrefix(type) }, (cached) => {
    if (!cached) {
      return cached;
    }
    const kept = cached.pages.map((page) => page.climbs.filter((climb) => !climbUuids.has(climb.uuid)));
    const goneCount = cached.pages.reduce((sum, page, index) => sum + page.climbs.length - kept[index].length, 0);
    return goneCount === 0
      ? cached
      : {
          ...cached,
          pages: cached.pages.map((page, index) => ({ ...shiftListCounts(page, -goneCount), climbs: kept[index] })),
        };
  });
}
