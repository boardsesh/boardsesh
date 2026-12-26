import { useCallback, useEffect, useRef, useState } from 'react';
import { VideoLibraryError, type LibraryErrorCode } from '../../../modules/video-intake/src/library-contract';
import { openLatest } from '../../lib/attempts/open-latest';
import type { Attempt } from '../../lib/attempts/types';
import type { Archive } from '../../lib/attempts/use-archive';
import type { CloudProgress } from './FromCloud';
import { useMayFetch } from './use-may-fetch';
import type { Viewing } from './WatchAttempt';

/** The attempt that is being watched, with its video open until it is closed again. */
export function useWatching(archive: Archive, tell: (progress: CloudProgress | null) => void) {
  const [watching, setWatching] = useState<Viewing | null>(null);
  /** A linked one that didn't open. It stays there while the climber tries again. */
  const [stuck, setStuck] = useState<{ attempt: Attempt; code: LibraryErrorCode } | null>(null);
  const mayFetch = useMayFetch();
  const open = useRef<{ release: () => void } | null>(null);
  const stop = useCallback(() => {
    open.current?.release();
    open.current = null;
    setWatching(null);
  }, []);
  const close = useCallback(() => {
    stop();
    setStuck(null);
  }, [stop]);
  const here = useRef(false);
  useEffect(() => {
    here.current = true;
    return () => {
      here.current = false;
      close();
    };
  }, [close]);

  const watch = useCallback(
    async (attempt: Attempt) => {
      if (!here.current) {
        return;
      }
      stop();
      setStuck((before) => (before?.attempt.id === attempt.id ? before : null));
      const opening = openLatest(archive, attempt, (fraction) => tell({ fraction, stop }), mayFetch);
      open.current = opening;
      try {
        const { uri, now: linked } = await opening.opened;
        // They can have changed it in their photos since the list was read.
        const now = linked ?? (attempt.link ? undefined : attempt);
        if (open.current !== opening) {
          return;
        }
        if (now && archive.current()) {
          setStuck(null);
          setWatching({ attempt: now, uri });
        } else {
          close();
        }
      } catch (failure) {
        const isLibrary = failure instanceof VideoLibraryError;
        if (isLibrary && failure.code !== 'cancelled' && attempt.link) {
          // What the phone just said about it decides what the climber can do.
          const now = await archive.links.latest(attempt.id).catch(() => attempt);
          if (open.current === opening) {
            stop();
            setStuck(now ? { attempt: now, code: failure.code } : null);
          }
          return;
        }
        if (open.current === opening) {
          stop();
        }
        if (!isLibrary || failure.code !== 'cancelled') {
          throw failure;
        }
      } finally {
        tell(null);
      }
    },
    [archive, close, mayFetch, stop, tell],
  );
  return { watching, stuck, watch, close };
}
