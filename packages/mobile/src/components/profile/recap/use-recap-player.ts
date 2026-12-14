import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { initialRecapPlayerState, recapPlayerReducer, type RecapPlayerState } from './recap-player-state';

/** How long a page stays before the story moves on. */
export const RECAP_PAGE_MS = 5000;

/**
 * The current page's clock, for the progress bar. While `running`, the segment fills from
 * `fraction` to full over `remainingMs`; otherwise it stays at `fraction`.
 */
export type RecapClock = {
  pageGeneration: number;
  running: boolean;
  fraction: number;
  remainingMs: number;
};

export type UseRecapPlayerInput = {
  pageCount: number;
  initialIndex?: number;
  pageMs?: number;
  /**
   * Stops the clock without a long-press: a screen reader is running (the climber moves on
   * with the next and previous actions), the app is in the background, a share is open, or
   * a story holds one page still.
   */
  paused: boolean;
};

export type RecapPlayer = {
  state: RecapPlayerState;
  clock: RecapClock;
  next: () => void;
  back: () => void;
  hold: () => void;
  release: () => void;
};

/**
 * The recap story's navigation and its auto-advance. The page timer runs on the JS clock and
 * keeps the time left across a hold or a pause, so a page resumes where it stopped instead of
 * starting over. The last page's clock runs out and stays: the story never closes itself.
 */
export function useRecapPlayer({
  pageCount,
  initialIndex = 0,
  pageMs = RECAP_PAGE_MS,
  paused,
}: UseRecapPlayerInput): RecapPlayer {
  const [state, dispatch] = useReducer(recapPlayerReducer, { pageCount, initialIndex }, initialRecapPlayerState);
  const running = !paused && !state.held && pageCount > 0;
  const { pageGeneration } = state;
  const remaining = useRef({ pageGeneration, ms: pageMs });
  const [clock, setClock] = useState<RecapClock>({ pageGeneration, running: false, fraction: 0, remainingMs: pageMs });

  useEffect(() => {
    const page = remaining.current;
    if (page.pageGeneration !== pageGeneration) {
      page.pageGeneration = pageGeneration;
      page.ms = pageMs;
    }
    const fraction = 1 - page.ms / pageMs;
    setClock({ pageGeneration, running, fraction, remainingMs: page.ms });
    if (!running || page.ms <= 0) {
      return;
    }
    const startedAt = Date.now();
    const timer = setTimeout(() => {
      page.ms = 0;
      dispatch({ type: 'pageEnded' });
    }, page.ms);
    return () => {
      clearTimeout(timer);
      page.ms = Math.max(0, page.ms - (Date.now() - startedAt));
    };
  }, [running, pageGeneration, pageMs]);

  const next = useCallback(() => dispatch({ type: 'next' }), []);
  const back = useCallback(() => dispatch({ type: 'back' }), []);
  const hold = useCallback(() => dispatch({ type: 'hold' }), []);
  const release = useCallback(() => dispatch({ type: 'release' }), []);
  return useMemo(() => ({ state, clock, next, back, hold, release }), [state, clock, next, back, hold, release]);
}
