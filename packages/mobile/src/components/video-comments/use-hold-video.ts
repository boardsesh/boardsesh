import { useCallback, useEffect, useRef } from 'react';
import type { Playback } from '../video-compare/use-deck';

/**
 * Stops the video while they type, or while something is on top of it, and lets it go on after that. Not when
 * it stood still already, or when they went to a moment in it meanwhile. Only once each time: if they start it
 * again themselves, it plays, and when they stop it after that it stays so.
 */
export function useHoldVideo(isHeld: boolean, playback: Playback): { goTo: (seconds: number) => void } {
  const isRunning = playback.ready && playback.view.phase !== 'paused';
  const now = useRef({ ...playback, isRunning });
  now.current = { ...playback, isRunning };
  /** One that was still loading starts by itself later, and has to be stopped then. */
  const mayStop = useRef(false);
  const isWaiting = useRef(false);
  /** It takes a moment before it stands still. */
  const stoodStill = useRef(false);
  const stop = useCallback(() => {
    mayStop.current = false;
    isWaiting.current = true;
    stoodStill.current = false;
    now.current.deck.pause();
  }, []);
  useEffect(() => {
    if (!isHeld) {
      return;
    }
    mayStop.current = !now.current.ready;
    if (now.current.isRunning) {
      stop();
    }
    return () => {
      if (isWaiting.current && now.current.view.phase === 'paused') {
        now.current.deck.send({ type: 'play' });
      }
      isWaiting.current = false;
    };
  }, [isHeld, stop]);
  useEffect(() => {
    if (!isHeld) {
      return;
    }
    if (!isRunning) {
      stoodStill.current = true;
      return;
    }
    if (mayStop.current) {
      stop();
    } else if (stoodStill.current) {
      // That was them.
      isWaiting.current = false;
    }
  }, [isHeld, isRunning, stop]);
  return {
    goTo: useCallback((seconds: number) => {
      isWaiting.current = false;
      now.current.deck.pause();
      now.current.deck.seek(seconds);
    }, []),
  };
}
