import { useMemo } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { BoardUpcomingComp } from '@boardsesh/graphql/operations/comp-climber';
import { nowMs } from '../clock';
import { COMP_SLIPPED_START_MS } from './comp-lead-up';
import { boardCompQueryKey } from './comp-query-keys';
import type { CompSnapshotEntry } from './comp-live-snapshot';
import { useBoardUpcomingCompState } from './use-board-upcoming-comp';
import { useBoardComp } from './use-comp-snapshots';

/** The board's live stream opens this long before a comp starts: the window `boardComp` shows a scheduled comp in. */
export const COMP_STREAM_LEAD_MS = 24 * 60 * 60 * 1000;

/**
 * Whether the board's comp is close enough to need its live stream: it is on
 * now, or it starts within a day, or its start slipped by up to 12 hours. A
 * week out the cheap `boardUpcomingComp` read is all a screen needs.
 */
export function compNeedsLiveStream(upcoming: BoardUpcomingComp | null, nowMs: number): boolean {
  if (upcoming === null) {
    return false;
  }
  if (upcoming.status === 'live') {
    return true;
  }
  if (upcoming.status !== 'scheduled' || !upcoming.startsAt) {
    return false;
  }
  const startMs = Date.parse(upcoming.startsAt);
  if (Number.isNaN(startMs)) {
    return false;
  }
  const untilStartMs = startMs - nowMs;
  return untilStartMs <= COMP_STREAM_LEAD_MS && untilStartMs >= -COMP_SLIPPED_START_MS;
}

/**
 * A board's comp for the climber's screens (the wall button, the Comp sheet,
 * the Climbs header): the cheap `boardUpcomingComp` read always, and the live
 * `boardComp` stream only on comp day. `snapshot` is null until then.
 * `serverNow()` reads the server's clock once a snapshot has arrived, else the
 * phone's. `settled` is true once both reads have answered (or failed, or are
 * parked offline), so a caller can tell "no comp" from "not known yet".
 * `fresh` is true while the snapshot is one this watch's stream received since
 * it last (re)subscribed (`useBoardComp`), never a copy from before a drop.
 * Everything is off while `enabled` (the `gym-comps` flag) is false.
 *
 * `boardUpcomingComp` never answers with a finished comp, so once the board's
 * snapshot reads `finished` the stream stays open on that alone: the podium
 * stays up until the server says the board no longer shows the comp (12 hours
 * after it ends) and the stream clears it.
 */
export function useBoardCompWatch(boardUuid: string | null | undefined, options: { enabled: boolean }) {
  const { upcoming, settled: upcomingSettled } = useBoardUpcomingCompState(boardUuid, options);
  const queryClient = useQueryClient();
  // Re-read each render: the stream's writes to this entry re-render through `useBoardComp`.
  const cachedPhase = queryClient.getQueryData<CompSnapshotEntry>(boardCompQueryKey(boardUuid))?.snapshot?.phase;
  // Day-level precision: a render's clock is plenty to decide whether to stream.
  const streaming =
    options.enabled && Boolean(boardUuid) && (compNeedsLiveStream(upcoming, nowMs()) || cachedPhase === 'finished');
  const { snapshot, serverNow, isLoading, fresh: streamFresh } = useBoardComp(boardUuid, { enabled: streaming });
  // A disabled query still hands back its cached copy; once the stream is shut
  // that copy can be hours old, so it is never read as the board's state.
  const liveSnapshot = streaming ? snapshot : null;
  const settled = upcomingSettled && (!streaming || !isLoading);
  const fresh = streaming && streamFresh;
  return useMemo(
    () => ({ upcoming, snapshot: liveSnapshot, serverNow, settled, fresh }),
    [upcoming, liveSnapshot, serverNow, settled, fresh],
  );
}
