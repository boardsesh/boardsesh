'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  fetchClimbVideoPlayback,
  isVideoUnavailable,
  type ClimbVideoPlayback,
} from '@/app/lib/climb-videos/climb-video-requests';
import { nextRefresh } from '@boardsesh/video-links';
import type { VideoViewer } from './use-video-viewer';

export type VideoPlayback =
  /** Nothing asked yet: the visitor hasn't pressed play, or their account isn't known yet. */
  | { kind: 'idle' }
  | { kind: 'asking' }
  | { kind: 'ready'; playback: ClimbVideoPlayback }
  /** The server says it can't be watched, which it says the same way for every reason. */
  | { kind: 'unavailable' }
  /** No answer: no signal, or the server is down. */
  | { kind: 'failed' };

const IDLE: VideoPlayback = { kind: 'idle' };
const ASKING: VideoPlayback = { kind: 'asking' };

/**
 * The links one video plays from, and a fresh one a minute before each runs out. Ported from the
 * browser app's `useBrowserPlayback`. Nothing is asked until `enabled` (the visitor pressed play)
 * and the viewer is known. `askAgain` is for a player that failed with the link it had, and for
 * Try again. Links belong to the account that asked: another one signing in drops them and asks
 * again. The links live in this state only, never in a query cache, storage or a log.
 */
export function useVideoPlayback(
  id: string,
  enabled: boolean,
  viewer: VideoViewer,
): { playback: VideoPlayback; askAgain: () => void } {
  const viewerKey = viewer.ready && enabled ? viewer.key : null;
  // The token is read when asking, so a refreshed token for the same account changes nothing.
  // Declared before the asking effect, so it runs first in the same commit.
  const token = useRef<string | null>(null);
  const currentToken = viewer.ready ? viewer.token : null;
  useEffect(() => {
    token.current = currentToken;
  }, [currentToken]);
  const [answer, setAnswer] = useState<{ key: string; playback: VideoPlayback } | null>(null);
  const [round, setRound] = useState(0);
  const isAsking = useRef(false);
  const floorsInARow = useRef(0);
  // Set by `askAgain`: the link in hand already failed (or the visitor pressed Try again), so an ask without an answer
  // must say so. The timed refresh leaves it unset and keeps the old link, which still plays what the browser holds.
  const mustReplace = useRef(false);
  useEffect(() => {
    if (viewerKey === null) {
      return;
    }
    let isCurrent = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    isAsking.current = true;
    const settle = (next: (before: VideoPlayback | null) => VideoPlayback) =>
      setAnswer((before) => ({
        key: viewerKey,
        playback: next(before?.key === viewerKey ? before.playback : null),
      }));
    fetchClimbVideoPlayback(id, token.current).then(
      (links) => {
        if (!isCurrent) {
          return;
        }
        isAsking.current = false;
        mustReplace.current = false;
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
        const keepsOldLink = !mustReplace.current;
        mustReplace.current = false;
        if (isVideoUnavailable(error)) {
          settle(() => ({ kind: 'unavailable' }));
          return;
        }
        // A link that is out still plays what the browser already has, so a timed refresh without an answer keeps
        // it. One that already failed in the player is dead: keeping it would leave a broken player with no notice.
        settle((before) => (keepsOldLink && before?.kind === 'ready' ? before : { kind: 'failed' }));
      },
    );
    return () => {
      isCurrent = false;
      isAsking.current = false;
      clearTimeout(timer);
    };
  }, [id, round, viewerKey]);
  useEffect(() => {
    floorsInARow.current = 0;
    mustReplace.current = false;
  }, [id, viewerKey]);
  // One ask at a time: during one already out (a timed refresh), its answer stands for this one too, failure included.
  const askAgain = useCallback(() => {
    mustReplace.current = true;
    if (!isAsking.current) {
      setRound((before) => before + 1);
    }
  }, []);
  if (viewerKey === null) {
    return { playback: IDLE, askAgain };
  }
  const playback = answer?.key === viewerKey ? answer.playback : ASKING;
  return { playback, askAgain };
}
