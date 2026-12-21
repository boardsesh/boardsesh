import {
  upNextStart,
  withPlaylistTrackResume,
  type ClimbQueue,
  type ClimbQueueItem,
  type PlaylistSuggestionSource,
} from '@boardsesh/queue';
import type { ActiveBoardForCompatibility } from '@boardsesh/board-config';
import {
  findQueuedListNeighbour,
  isListWalkEntry,
  prepareQueueNavigation,
  resolveTrackPosition,
  selectNextQueueItemWithSuggestions,
  swipeWalksPast,
  type PreparedQueueNavigation,
  type ReachableClimbPredicate,
} from './queue-navigation';

/**
 * The board a forward walk is filtered against: the same two inputs the queue
 * provider's `nextClimb` and the player pass to
 * {@link selectNextQueueItemWithSuggestions}. Omit both and the walk is
 * board-blind, which only changes which queued climbs it walks past.
 */
export type QueueWalkBoard = {
  activeConfig?: ActiveBoardForCompatibility;
  isReachable?: ReachableClimbPredicate;
};

type QueueWalkOptions = QueueWalkBoard & {
  /** F3 now-slot mode: the History / Up next line while nothing is current. */
  historyCount?: number | null;
};

export type UpNextSkipReason = 'list' | 'incompatible';

/**
 * Queue rows a swipe reaches, keyed by absolute index so the sheet can mark
 * skips without moving entries or changing the edit and drag coordinates.
 *
 * Scan the queue once for playable picks, then follow just the queued part
 * of the list. The first peek leaves the queue for good. Walking every
 * suggestion or rescanning the remaining queue per step would be costly for
 * the player badge, which updates even with the sheet closed.
 */
export function projectUpNext(
  queue: ClimbQueue,
  currentItem: ClimbQueueItem | null,
  source: PlaylistSuggestionSource | null,
  { historyCount, activeConfig, isReachable }: QueueWalkOptions = {},
): { count: number; skipped: ReadonlyMap<number, UpNextSkipReason> } {
  const start = upNextStart(queue, currentItem, historyCount);
  const skipped = new Map<number, UpNextSkipReason>();
  if (!source && !activeConfig) {
    return { count: queue.length - start, skipped };
  }

  const prepared = source ? prepareQueueNavigation(queue) : undefined;
  let position = resolveTrackPosition(queue, currentItem, source, prepared);
  let lastPlayed = currentItem ? start - 1 : -1;
  let aheadOnly = position.kind === 'upNext';
  for (let index = start; index < queue.length; index += 1) {
    const item = queue[index];
    if (position.kind !== 'off' && source && isListWalkEntry(item, source)) {
      skipped.set(index, 'list');
      continue;
    }
    if (swipeWalksPast(item, activeConfig, isReachable)) {
      skipped.set(index, 'incompatible');
      continue;
    }
    lastPlayed = index;
    if (!source) {
      continue;
    }
    if (position.kind === 'off') {
      position = resolveTrackPosition(queue, item, source, prepared);
      aheadOnly = position.kind === 'upNext';
    } else {
      // A manual pick of the list successor advances the list. Other picks
      // leave it where it was and resume only at an entry ahead of them.
      const next = (position.kind === 'list' ? position.trackIndex : position.resumeIndex) + 1;
      aheadOnly = source.climbs[next]?.uuid !== item.climb?.uuid;
      if (!aheadOnly) {
        position = { kind: 'list', trackIndex: next };
      }
    }
  }

  // The list can reuse an adjacent saved row. Count that exact entry, never
  // another copy of the climb that the walk left behind (#7237, #7250).
  if (source && prepared && position.kind !== 'off' && lastPlayed >= 0) {
    let next = (position.kind === 'list' ? position.trackIndex : position.resumeIndex) + 1;
    // A backward step can only reuse the immediately preceding entry, so
    // History is visited from its end without gaps. Never count those visits.
    let unseenHistoryEnd = currentItem ? start - 1 : start;
    while (skipped.size && next < source.climbs.length) {
      const neighbour = findQueuedListNeighbour(
        queue,
        lastPlayed,
        source.climbs[next].uuid,
        1,
        activeConfig,
        isReachable,
        aheadOnly,
      );
      const index = neighbour && prepared.firstIndexByUuid.get(neighbour.uuid);
      if (index == null) {
        break;
      }
      if (index < unseenHistoryEnd) {
        // From History a swipe can pass an incompatible Now and reach a saved row ahead.
        unseenHistoryEnd = index;
      } else if (!skipped.delete(index)) {
        break; // Now or a previously reached entry.
      }
      // Moving behind an explicit pick makes that pick Next again. The
      // forward walk ends on this repeated entry, before any further list rows.
      if (
        index < lastPlayed &&
        !isListWalkEntry(queue[lastPlayed], source) &&
        !swipeWalksPast(queue[lastPlayed], activeConfig, isReachable)
      ) {
        break;
      }
      lastPlayed = index;
      aheadOnly = false;
      next += 1;
    }
  }
  return { count: queue.length - start - skipped.size, skipped };
}

/**
 * Walk forward from `from` along `source` exactly as successive swipes do, and
 * return every climb reached, in order.
 *
 * One step is {@link selectNextQueueItemWithSuggestions}, the selection the
 * player's swipe, Next, the MiniPlayer's ⏭ and the provider's `nextClimb` all
 * make. Between steps the track keeps the step's `trackResume`, as a look's
 * step does (`resolvePreviewStepSource`) and as committing it does
 * (`storeTrackResume`), so the walk plays Up next and then picks the list up
 * where it left off. Nothing is committed: a list climb is reached as the
 * transient peek a swipe would mint.
 *
 * Unlike `findUpcomingQueueItemsWithSuggestions` (the render prefetch), a
 * climb reached twice is listed twice: the second visit is a swipe too. The
 * walk ends at the first queue entry or peek it has already reached (a peek's
 * uuid comes from its climb, so a list that loops would otherwise walk
 * forever), and after `queue.length + track length + 1` steps at most.
 */
function walkForward(
  queue: ClimbQueue,
  from: ClimbQueueItem | null,
  source: PlaylistSuggestionSource | null,
  prepared: PreparedQueueNavigation,
  { activeConfig, isReachable, historyCount }: QueueWalkOptions,
): ClimbQueueItem[] {
  const walked: ClimbQueueItem[] = [];
  const reached = new Set<string>();
  if (from) {
    reached.add(from.uuid);
  }
  let walkFrom = from;
  let walkSource = source;
  let stepsLeft = queue.length + (source?.climbs.length ?? 0) + 1;
  while (stepsLeft > 0) {
    stepsLeft -= 1;
    const { item, trackResume } = selectNextQueueItemWithSuggestions(
      queue,
      walkFrom,
      walkSource,
      activeConfig,
      isReachable,
      prepared,
      historyCount,
    );
    if (!item || reached.has(item.uuid)) {
      return walked;
    }
    reached.add(item.uuid);
    if (walkSource && trackResume !== undefined) {
      walkSource = withPlaylistTrackResume(walkSource, trackResume, walkFrom?.uuid);
    }
    walkFrom = item;
    walked.push(item);
  }
  return walked;
}

/**
 * The queue sheet's "Then from Projects" (Then-signposts, 2026-11-02): the
 * climbs swipes from the queue's current climb reach after Up next, in the
 * order they reach them.
 *
 * It is the walk ({@link walkForward}) from `currentItem` along `source`, the
 * track the queue holds for it (`usePlaylistSuggestionSource`, the one the
 * player's top bar names), with every climb the sheet already lists under Now
 * or Up next left out: those are queue entries from the History / Up next line
 * on. What is left is the list part of the walk, mostly peeks of the list's
 * climbs. A list climb the queue's History still holds is listed too when a
 * swipe goes there, because it does: the list does not skip a climb for having
 * been climbed before.
 *
 * Empty with no track: the walk then never leaves the queue.
 */
export function resolveThenFromListItems(
  queue: ClimbQueue,
  currentItem: ClimbQueueItem | null,
  source: PlaylistSuggestionSource | null,
  options: QueueWalkOptions = {},
): ClimbQueueItem[] {
  if (!source) {
    return [];
  }
  const prepared = prepareQueueNavigation(queue);
  const line = upNextStart(queue, currentItem, options.historyCount);
  return walkForward(queue, currentItem, source, prepared, options).filter((item) => {
    const queueIndex = prepared.firstIndexByUuid.get(item.uuid);
    return queueIndex === undefined || queueIndex < line;
  });
}
