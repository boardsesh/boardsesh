import { useCallback, useEffect, useRef, useState } from 'react';
import { nextRefresh } from '@boardsesh/video-links';
import { useAuthGeneration } from '../../hooks/use-auth-generation';
import { isVideoGone } from '../../lib/climb-videos/is-video-gone';
import { climbVideoPlayback, type ClimbVideoPlayback } from '../../lib/video-post/climb-video-requests';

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
