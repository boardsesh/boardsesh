import { VideoLibraryError } from '../../../modules/video-intake/src/library-contract';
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
export function openLinkedSend(archive: Archive, { id }: Attempt, onProgress: (fraction: number) => void) {
  const opening = archive.openVideo(id, { network: true });
  opening.onProgress(onProgress);
  const read = async (): Promise<LinkedSend> => {
    try {
      const { uri } = await opening.opened;
      const attempt = await archive.links.latest(id);
      const bytes = keptVideos.sizeOf(uri);
      if (!attempt || bytes === null) {
        throw new VideoLibraryError('gone');
      }
      return { attempt, uri, bytes, isSame: () => archive.links.isSame(attempt), release: () => opening.release() };
    } catch (failure) {
      opening.release();
      throw failure;
    }
  };
  return { opened: read(), release: () => opening.release() };
}

export const wasCancelled = (failure: unknown) => failure instanceof VideoLibraryError && failure.code === 'cancelled';
