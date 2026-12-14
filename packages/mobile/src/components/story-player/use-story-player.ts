import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { initialStoryPlayerState, storyPlayerReducer, type StoryPlayerState } from './story-player-state';

/** How long a page stays before the story moves on. */
export const STORY_PAGE_MS = 5000;

/**
 * The current page's clock, for the progress bar. While `running`, the segment fills from
 * `fraction` to full over `remainingMs`; otherwise it stays at `fraction`.
 */
export type StoryClock = {
  pageGeneration: number;
  running: boolean;
  fraction: number;
  remainingMs: number;
};

export type UseStoryPlayerInput = {
  pageCount: number;
  initialIndex?: number;
  pageMs?: number;
  /**
   * Stops the clock without a long-press: a screen reader is running (the viewer moves on
   * with Next and the previous and next actions), the app is in the background, a share
   * sheet is open, or a capture holds one page still.
   */
  paused: boolean;
};

export type StoryPlayer = {
  state: StoryPlayerState;
  clock: StoryClock;
  next: () => void;
  back: () => void;
  hold: () => void;
  release: () => void;
};

/**
 * A story's navigation and its auto-advance. The page timer runs on the JS clock and keeps the
 * time left across a hold or a pause, so a page resumes where it stopped instead of starting
 * over. The last page's clock runs out and stays: the story never closes itself.
 */
export function useStoryPlayer({
  pageCount,
  initialIndex = 0,
  pageMs = STORY_PAGE_MS,
  paused,
}: UseStoryPlayerInput): StoryPlayer {
  const [state, dispatch] = useReducer(storyPlayerReducer, { pageCount, initialIndex }, initialStoryPlayerState);
  const running = !paused && !state.held && pageCount > 0;
  const { pageGeneration } = state;
  const remaining = useRef({ pageGeneration, ms: pageMs });
  const [clock, setClock] = useState<StoryClock>({ pageGeneration, running: false, fraction: 0, remainingMs: pageMs });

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
