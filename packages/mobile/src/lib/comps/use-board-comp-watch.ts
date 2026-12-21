import { useMemo } from 'react';
import type { BoardUpcomingComp } from '@boardsesh/graphql/operations/comp-climber';
import { nowMs } from '../clock';
import { COMP_SLIPPED_START_MS } from './comp-lead-up';
import { useBoardUpcomingComp } from './use-board-upcoming-comp';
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
 * phone's. Everything is off while `enabled` (the `gym-comps` flag) is false.
 */
export function useBoardCompWatch(boardUuid: string | null | undefined, options: { enabled: boolean }) {
  const upcoming = useBoardUpcomingComp(boardUuid, options);
  // Day-level precision: a render's clock is plenty to decide whether to stream.
  const streaming = options.enabled && compNeedsLiveStream(upcoming, nowMs());
  const { snapshot, serverNow } = useBoardComp(boardUuid, { enabled: streaming });
  // A disabled query still hands back its cached copy; once the stream is shut
  // that copy can be hours old, so it is never read as the board's state.
  const liveSnapshot = streaming ? snapshot : null;
  return useMemo(() => ({ upcoming, snapshot: liveSnapshot, serverNow }), [upcoming, liveSnapshot, serverNow]);
}
