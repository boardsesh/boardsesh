import { VideoLibraryError } from '../../../modules/video-intake/src/library-contract';
import { openLatest, type MayFetch } from '../attempts/open-latest';
import type { Attempt } from '../attempts/types';
import type { Archive } from '../attempts/use-archive';
import { keptVideos } from './kept-videos';

/** A send whose video stays in the climber's own photos. What goes up is always our own cut of it. */
export type LinkedSend = {
  /** The way it was once the video was open. */
  attempt: Attempt;
  uri: string;
  bytes: number;
  /** Whether it is still the video that the climber looked at. */
  isSame: () => Promise<boolean>;
  release: () => void;
};

/** Holds the video open until `release`, so nothing is copied before the cut. It comes from iCloud when it has to. */
export function openLinkedSend(
  archive: Archive,
  attempt: Attempt,
  onProgress: (fraction: number) => void,
  mayFetch: MayFetch,
  onChange: 'reopen' | 'reject' = 'reopen',
) {
  const { opened, release } = openLatest(archive, attempt, onProgress, mayFetch, onChange);
  const read = async (): Promise<LinkedSend> => {
    const { uri, now } = await opened;
    const bytes = keptVideos.sizeOf(uri);
    if (!now || bytes === null) {
      release();
      throw new VideoLibraryError('gone');
    }
    return { attempt: now, uri, bytes, isSame: () => archive.links.isSame(now), release };
  };
  return { opened: read(), release };
}

export const wasCancelled = (failure: unknown) => failure instanceof VideoLibraryError && failure.code === 'cancelled';
