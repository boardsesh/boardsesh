import { useCallback, useEffect, useRef, useState } from 'react';
import { VideoLibraryError, type VideoOpening } from '../../../modules/video-intake/src/library-contract';
import type { Attempt } from '../../lib/attempts/types';
import type { Archive } from '../../lib/attempts/use-archive';
import type { CloudProgress } from './FromCloud';
import type { Viewing } from './WatchAttempt';

/** The attempt that is being watched, with its video open until it is closed again. */
export function useWatching(archive: Archive, tell: (progress: CloudProgress | null) => void) {
  const [watching, setWatching] = useState<Viewing | null>(null);
  const open = useRef<VideoOpening | null>(null);
  const close = useCallback(() => {
    open.current?.release();
    open.current = null;
    setWatching(null);
  }, []);
  useEffect(() => close, [close]);

  const watch = useCallback(
    async (attempt: Attempt) => {
      close();
      const opening = archive.openVideo(attempt.id, { network: true });
      open.current = opening;
      opening.onProgress((fraction) => tell({ fraction, stop: close }));
      try {
        const { uri } = await opening.opened;
        // They can have changed it in their photos since the list was read.
        const now = attempt.link ? await archive.links.latest(attempt.id) : attempt;
        if (open.current !== opening) {
          return;
        }
        if (now && archive.current()) {
          setWatching({ attempt: now, uri });
        } else {
          close();
        }
      } catch (failure) {
        if (open.current === opening) {
          close();
        }
        if (!(failure instanceof VideoLibraryError) || failure.code !== 'cancelled') {
          throw failure;
        }
      } finally {
        tell(null);
      }
    },
    [archive, close, tell],
  );
  return { watching, watch, close };
}
