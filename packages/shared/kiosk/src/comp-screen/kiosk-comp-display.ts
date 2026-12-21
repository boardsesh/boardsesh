/**
 * What a gym kiosk does with the comps on its boards (docs/product/gym-comps.md,
 * "On the kiosk"). Pure: the web kiosk feeds it one `boardComp` snapshot per
 * board slot and renders the answer.
 *
 * - A comp from the first category's start to its last podium takes the whole
 *   screen: phase live, break, between_categories or finished. The server only
 *   sends a finished comp for 12 hours, so that window is the server's.
 * - A comp that has not started (phase upcoming) is a card beside the normal
 *   board slots.
 * - `hideComps` on the kiosk layout turns both off.
 */
import { parseTime } from './comp-lookup';
import type { CompLiveSnapshot } from './snapshot-types';

export interface KioskCompBoardFeed {
  boardUuid: string;
  /** Null while the board has no comp, before the first event and after the stream drops. */
  snapshot: CompLiveSnapshot | null;
}

export type KioskCompDisplay =
  | { mode: 'normal' }
  | { mode: 'lead_up'; boardUuid: string; snapshot: CompLiveSnapshot }
  | { mode: 'takeover'; boardUuid: string; snapshot: CompLiveSnapshot };

const NORMAL: KioskCompDisplay = { mode: 'normal' };

/** Lower wins when two boards each have a comp on: a running comp beats one that has ended. */
const TAKEOVER_RANK: Partial<Record<CompLiveSnapshot['phase'], number>> = {
  live: 0,
  break: 1,
  between_categories: 2,
  finished: 3,
};

function isShown(snapshot: CompLiveSnapshot): boolean {
  return snapshot.comp.status !== 'cancelled' && snapshot.comp.status !== 'draft';
}

export function decideKioskCompDisplay(
  feeds: readonly KioskCompBoardFeed[],
  options: { hideComps: boolean },
): KioskCompDisplay {
  if (options.hideComps) {
    return NORMAL;
  }
  let takeover: { feed: KioskCompBoardFeed; snapshot: CompLiveSnapshot; rank: number } | null = null;
  let leadUp: { feed: KioskCompBoardFeed; snapshot: CompLiveSnapshot; startsAtMs: number } | null = null;

  for (const feed of feeds) {
    const snapshot = feed.snapshot;
    if (snapshot === null || !isShown(snapshot)) {
      continue;
    }
    const rank = TAKEOVER_RANK[snapshot.phase];
    if (rank !== undefined) {
      if (takeover === null || rank < takeover.rank) {
        takeover = { feed, snapshot, rank };
      }
      continue;
    }
    if (snapshot.phase === 'upcoming') {
      const startsAtMs = parseTime(snapshot.comp.startsAt) ?? Number.POSITIVE_INFINITY;
      if (leadUp === null || startsAtMs < leadUp.startsAtMs) {
        leadUp = { feed, snapshot, startsAtMs };
      }
    }
  }

  if (takeover !== null) {
    return { mode: 'takeover', boardUuid: takeover.feed.boardUuid, snapshot: takeover.snapshot };
  }
  if (leadUp !== null) {
    return { mode: 'lead_up', boardUuid: leadUp.feed.boardUuid, snapshot: leadUp.snapshot };
  }
  return NORMAL;
}

/** Epoch ms, inclusive. `endMs` is infinite while the comp still runs. */
export interface CompBoardWindow {
  startMs: number;
  endMs: number;
}

const STARTED_STATUSES = new Set(['live', 'paused', 'finished', 'published']);

/**
 * When the comp held the board, in epoch ms, or null before it started.
 * Climbs lit on the board inside this window are the host's lighting device
 * working the ladder, not a climber's session.
 *
 * It opens at the first category's actual start. It stays open while the comp
 * runs (breaks included: the public stream does not say when a pause began),
 * and once the comp is finished it closes at the last counted go.
 */
export function compBoardWindow(snapshot: CompLiveSnapshot): CompBoardWindow | null {
  if (snapshot.phase === 'upcoming') {
    return null;
  }
  const startTimes = snapshot.categories
    .filter((category) => STARTED_STATUSES.has(category.status))
    .map((category) => parseTime(category.estimatedStartAt))
    .filter((startMs): startMs is number => startMs !== null);
  if (startTimes.length === 0) {
    return null;
  }
  const startMs = Math.min(...startTimes);
  if (snapshot.phase !== 'finished') {
    return { startMs, endMs: Number.POSITIVE_INFINITY };
  }
  const lastGoMs = parseTime(snapshot.lastCall?.at ?? null);
  return { startMs, endMs: Math.max(startMs, lastGoMs ?? startMs) };
}
