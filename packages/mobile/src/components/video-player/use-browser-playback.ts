import { useCallback, useEffect, useRef, useState } from 'react';
import { isVideoGone } from '../../lib/climb-videos/is-video-gone';
import { climbVideoPlayback, type ClimbVideoPlayback } from '../../lib/video-post/climb-video-requests';

/** A new link this long before the old one ends, so a seek near the end still has a good one. */
const REFRESH_LEAD_MS = 60_000;
/** Never sooner than this, so a link that is already out, or a clock that is off, cannot ask in a loop. */
const REFRESH_FLOOR_MS = 5_000;
/** The longest wait `setTimeout` takes. A link never lasts that long, but a wrong date could. */
const LONGEST_TIMEOUT_MS = 2_147_483_647;

/** How long to wait before asking for a new link to a video that plays from one ending at `expiresAt`. */
export function refreshDelay(expiresAt: string, now: number): number {
  const endsAt = Date.parse(expiresAt);
  if (Number.isNaN(endsAt)) {
    return REFRESH_FLOOR_MS;
  }
  return Math.min(Math.max(endsAt - now - REFRESH_LEAD_MS, REFRESH_FLOOR_MS), LONGEST_TIMEOUT_MS);
}

export type BrowserPlayback =
  | { kind: 'asking' }
  | { kind: 'ready'; playback: ClimbVideoPlayback }
  /** The server says it can't be watched, which it says the same way for every reason. */
  | { kind: 'unavailable' }
  /** No answer: no signal, or the server is down. */
  | { kind: 'failed' };

/**
 * The links that one video plays from in the browser, and a fresh one before each runs out. `askAgain` is for a
 * player that failed with the link it had, and for Try again.
 */
export function useBrowserPlayback(id: string): { playback: BrowserPlayback; askAgain: () => void } {
  const [playback, setPlayback] = useState<BrowserPlayback>({ kind: 'asking' });
  const [round, setRound] = useState(0);
  const isAsking = useRef(false);
  useEffect(() => {
    let isCurrent = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    isAsking.current = true;
    climbVideoPlayback(id).then(
      (links) => {
        if (!isCurrent) {
          return;
        }
        isAsking.current = false;
        setPlayback({ kind: 'ready', playback: links });
        timer = setTimeout(() => setRound((before) => before + 1), refreshDelay(links.expiresAt, Date.now()));
      },
      (error: unknown) => {
        if (!isCurrent) {
          return;
        }
        isAsking.current = false;
        if (isVideoGone(error)) {
          setPlayback({ kind: 'unavailable' });
          return;
        }
        // A link that is out still plays what the browser already has, so a refresh without an answer keeps it.
        setPlayback((before) => (before.kind === 'ready' ? before : { kind: 'failed' }));
      },
    );
    return () => {
      isCurrent = false;
      clearTimeout(timer);
    };
  }, [id, round]);
  const askAgain = useCallback(() => {
    if (!isAsking.current) {
      setRound((before) => before + 1);
    }
  }, []);
  return { playback, askAgain };
}
