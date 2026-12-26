import { useCallback, useEffect, useState } from 'react';
import { VideoLibraryError, type LibraryErrorCode } from '../../../modules/video-intake/src/library-contract';
import type { Archive } from './use-archive';

export type AttemptVideo =
  /** `fraction`: how much of it the phone has fetched from iCloud, or null while it doesn't have to. */
  | { state: 'opening'; fraction: number | null }
  | { state: 'open'; uri: string }
  | { state: 'failed'; code: LibraryErrorCode };

const opening: AttemptVideo = { state: 'opening', fraction: null };

/**
 * A linked video for as long as this is on screen. It never goes over the network by itself: it fails with
 * `cloud`, and `fetch` gets it once the climber asked. Belongs to one video, so give it a key.
 */
export function useAttemptVideo(archive: Archive, id: string) {
  const [asked, setAsked] = useState({ network: false });
  const [video, setVideo] = useState(opening);
  useEffect(() => {
    let isHere = true;
    const show = (next: AttemptVideo) => isHere && setVideo(next);
    const attempt = archive.openVideo(id, asked);
    attempt.onProgress((fraction) => show({ state: 'opening', fraction }));
    attempt.opened.then(
      ({ uri }) => show({ state: 'open', uri }),
      (failure: unknown) =>
        show({ state: 'failed', code: failure instanceof VideoLibraryError ? failure.code : 'unreadable' }),
    );
    return () => {
      isHere = false;
      attempt.release();
    };
  }, [archive, id, asked]);
  const again = useCallback((network: boolean) => {
    setVideo(opening);
    setAsked({ network });
  }, []);
  const fetch = useCallback(() => again(true), [again]);
  const stop = useCallback(() => again(false), [again]);
  return { video, fetch, stop };
}
