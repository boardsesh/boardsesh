import { useCallback, useEffect, useRef, useState } from 'react';
import { useAuthGeneration } from '../../hooks/use-auth-generation';
import { isVideoGone } from '../../lib/climb-videos/is-video-gone';
import { climbVideoPlayback, type ClimbVideoPlayback } from '../../lib/video-post/climb-video-requests';

/** A new link this long before the old one ends, so a seek near the end still has a good one. */
const REFRESH_LEAD_MS = 60_000;
/** Never sooner than this, so a link that is already out, or a clock that is off, cannot ask in a loop. */
const REFRESH_FLOOR_MS = 5_000;
/** The longest wait `setTimeout` takes. A link never lasts that long, but a wrong date could. */
const LONGEST_TIMEOUT_MS = 2_147_483_647;
/** The most a run of links that look ended on arrival backs off to. */
const BACKOFF_CEILING_MS = 5 * 60_000;

/** How long to wait before asking for a new link to a video that plays from one ending at `expiresAt`. */
export function refreshDelay(expiresAt: string, now: number): number {
  const endsAt = Date.parse(expiresAt);
  if (Number.isNaN(endsAt)) {
    return REFRESH_FLOOR_MS;
  }
  return Math.min(Math.max(endsAt - now - REFRESH_LEAD_MS, REFRESH_FLOOR_MS), LONGEST_TIMEOUT_MS);
}

/**
 * The wait before the next link, and how many links in a row have looked ended on arrival. A browser clock that runs
 * ahead of the server's by more than a link's life sees every link as ended: without this it would ask every five
 * seconds for as long as the page is open. Each such link in a row doubles the wait, up to five minutes, and the
 * first link with time left on it starts over.
 */
export function nextRefresh(
  expiresAt: string,
  now: number,
  floorsInARow: number,
): { delay: number; floorsInARow: number } {
  const delay = refreshDelay(expiresAt, now);
  if (delay > REFRESH_FLOOR_MS) {
    return { delay, floorsInARow: 0 };
  }
  const backedOff = Math.min(REFRESH_FLOOR_MS * 2 ** Math.min(floorsInARow, 16), BACKOFF_CEILING_MS);
  return { delay: backedOff, floorsInARow: floorsInARow + 1 };
}

export type BrowserPlayback =
  | { kind: 'asking' }
  | { kind: 'ready'; playback: ClimbVideoPlayback }
  /** The server says it can't be watched, which it says the same way for every reason. */
  | { kind: 'unavailable' }
  /** No answer: no signal, or the server is down. */
  | { kind: 'failed' };

const ASKING: BrowserPlayback = { kind: 'asking' };

/**
 * The links that one video plays from in the browser, and a fresh one before each runs out. `askAgain` is for a
 * player that failed with the link it had, and for Try again. Links are for the account that asked: another one
 * signing in (in another tab, say) drops them and asks again.
 */
export function useBrowserPlayback(id: string): { playback: BrowserPlayback; askAgain: () => void } {
  const generation = useAuthGeneration();
  const [answer, setAnswer] = useState<{ generation: number; playback: BrowserPlayback } | null>(null);
  const [round, setRound] = useState(0);
  const isAsking = useRef(false);
  const floorsInARow = useRef(0);
  useEffect(() => {
    let isCurrent = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    isAsking.current = true;
    const settle = (next: (before: BrowserPlayback | null) => BrowserPlayback) =>
      setAnswer((before) => ({
        generation,
        playback: next(before?.generation === generation ? before.playback : null),
      }));
    climbVideoPlayback(id).then(
      (links) => {
        if (!isCurrent) {
          return;
        }
        isAsking.current = false;
        settle(() => ({ kind: 'ready', playback: links }));
        const next = nextRefresh(links.expiresAt, Date.now(), floorsInARow.current);
        floorsInARow.current = next.floorsInARow;
        timer = setTimeout(() => setRound((before) => before + 1), next.delay);
      },
      (error: unknown) => {
        if (!isCurrent) {
          return;
        }
        isAsking.current = false;
        if (isVideoGone(error)) {
          settle(() => ({ kind: 'unavailable' }));
          return;
        }
        // A link that is out still plays what the browser already has, so a refresh without an answer keeps it.
        settle((before) => (before?.kind === 'ready' ? before : { kind: 'failed' }));
      },
    );
    return () => {
      isCurrent = false;
      clearTimeout(timer);
    };
  }, [id, round, generation]);
  useEffect(() => {
    floorsInARow.current = 0;
  }, [id, generation]);
  const askAgain = useCallback(() => {
    if (!isAsking.current) {
      setRound((before) => before + 1);
    }
  }, []);
  const playback = answer?.generation === generation ? answer.playback : ASKING;
  return { playback, askAgain };
}
