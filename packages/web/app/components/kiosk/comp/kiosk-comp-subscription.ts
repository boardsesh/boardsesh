// One board's `boardComp` subscription on the kiosk's shared graphql-ws client.
//
// graphql-ws already re-subscribes after a reconnect (and the server sends the
// current snapshot first on every subscribe), so this only covers what it
// does not:
//
// - A stream that errors out falls back to "no comp" at once, so the TV shows
//   its normal boards instead of a frozen or broken comp screen, and is tried
//   again later.
// - A stream the server completes (the `gym-comps` flag is off, or the board
//   went private) is tried again after a longer wait, so a flag flip reaches
//   the TV without a reload.
// - The server publishes only when a comp is written, but which comp a board
//   shows also moves with the clock: a scheduled comp comes into its 24-hour
//   window, a finished one leaves after 12 hours. While nothing is running the
//   stream is opened again every 15 minutes to read the current answer. A
//   running comp sends an event on every change, so it is left alone.

import { compServerClockOffset, type CompLiveSnapshot } from '@boardsesh/kiosk';
import { BOARD_COMP_SUBSCRIPTION } from '@boardsesh/graphql/operations';
import { subscribe, type Client } from '@/app/lib/realtime/graphql-client';

export type KioskCompFeedEntry = {
  snapshot: CompLiveSnapshot | null;
  /** Add to `Date.now()` to read the server clock, measured when the snapshot arrived. */
  clockOffsetMs: number;
  /** Local `Date.now()` when the snapshot arrived. */
  receivedAtMs: number;
};

export const KIOSK_COMP_RETRY_AFTER_ERROR_MS = 30_000;
export const KIOSK_COMP_RETRY_AFTER_COMPLETE_MS = 10 * 60_000;
export const KIOSK_COMP_RESEED_WHILE_IDLE_MS = 15 * 60_000;

export function emptyKioskCompFeedEntry(receivedAtMs: number): KioskCompFeedEntry {
  return { snapshot: null, clockOffsetMs: 0, receivedAtMs };
}

/** No comp, one not started yet, or one finished: the next change may come from the clock alone. */
function waitsOnTheClock(snapshot: CompLiveSnapshot | null): boolean {
  return snapshot === null || snapshot.phase === 'upcoming' || snapshot.phase === 'finished';
}

/** Subscribe to one board's comp; returns a stop function that also cancels any pending retry. */
export function subscribeKioskBoardComp(
  client: Client,
  boardUuid: string,
  onEntry: (entry: KioskCompFeedEntry) => void,
  now: () => number = Date.now,
): () => void {
  let stopped = false;
  let unsubscribe: (() => void) | null = null;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  let reseedTimer: ReturnType<typeof setTimeout> | null = null;
  // graphql-ws calls `complete` on a stream we closed ourselves, a tick later:
  // callbacks from any stream but the current one are ignored.
  let generation = 0;

  const clearReseed = () => {
    if (reseedTimer !== null) {
      clearTimeout(reseedTimer);
      reseedTimer = null;
    }
  };

  const closeCurrent = () => {
    generation += 1;
    const current = unsubscribe;
    unsubscribe = null;
    current?.();
  };

  const retryAfter = (delayMs: number) => {
    clearReseed();
    // An error that arrives with data can leave the stream open: close it so
    // the retry never runs two subscriptions for one board.
    closeCurrent();
    if (stopped || retryTimer !== null) {
      return;
    }
    retryTimer = setTimeout(() => {
      retryTimer = null;
      start();
    }, delayMs);
  };

  const reseedLater = () => {
    clearReseed();
    reseedTimer = setTimeout(() => {
      reseedTimer = null;
      // The last snapshot stays on screen until the new stream's first one.
      closeCurrent();
      start();
    }, KIOSK_COMP_RESEED_WHILE_IDLE_MS);
  };

  function start() {
    if (stopped) {
      return;
    }
    const streamGeneration = generation;
    const isCurrent = () => streamGeneration === generation;
    unsubscribe = subscribe<{ boardComp: CompLiveSnapshot | null }>(
      client,
      { query: BOARD_COMP_SUBSCRIPTION, variables: { boardUuid } },
      {
        next: (data) => {
          if (!isCurrent()) {
            return;
          }
          const receivedAtMs = now();
          const snapshot = data.boardComp ?? null;
          onEntry({
            snapshot,
            clockOffsetMs: snapshot ? compServerClockOffset(snapshot.serverTime, receivedAtMs) : 0,
            receivedAtMs,
          });
          if (waitsOnTheClock(snapshot)) {
            reseedLater();
          } else {
            clearReseed();
          }
        },
        error: () => {
          if (!isCurrent()) {
            return;
          }
          onEntry(emptyKioskCompFeedEntry(now()));
          retryAfter(KIOSK_COMP_RETRY_AFTER_ERROR_MS);
        },
        complete: () => {
          if (!isCurrent()) {
            return;
          }
          retryAfter(KIOSK_COMP_RETRY_AFTER_COMPLETE_MS);
        },
      },
    );
  }

  start();
  return () => {
    stopped = true;
    clearReseed();
    if (retryTimer !== null) {
      clearTimeout(retryTimer);
      retryTimer = null;
    }
    closeCurrent();
  };
}
