import {
  VideoLibraryError,
  videoLibrary,
  type OpenVideo,
  type VideoLink,
  type VideoOpening,
} from '../../../modules/video-intake/src/library';
import type { Archive } from './archive';

type Found = { durationMs: number; link: VideoLink | null; isStored: number };

const find = ({ catalog }: Archive, id: string) =>
  catalog.db.getFirstAsync<Found>(
    `SELECT durationMs,isStored,(SELECT link FROM sources WHERE id=?1) AS link FROM (
       SELECT json_extract(payload,'$.durationMs') AS durationMs,
         synced IS NOT NULL AND digest IS NOT NULL AS isStored FROM clips
         WHERE id=?1 AND state IN ('ready','remote','missing')
       UNION ALL SELECT durationMs,0 FROM review WHERE id=?1 AND state IN ('ready','missing'))`,
    [id],
  );

/** `original`: the video in the climber's library, also when there is a copy of it in Boardsesh. */
export type OpenOptions = { network: boolean; original?: boolean };

/**
 * The one way to the video of an attempt or of a video in review: the file in Boardsesh, the climber's own video
 * in their library, or the copy in their personal storage. The last two only come over the network when `network`
 * allows it, and say `cloud` otherwise. The `uri` is good until `release`.
 */
export function openVideo(archive: Archive, id: string, { network, original = false }: OpenOptions): VideoOpening {
  const listeners = new Set<(fraction: number) => void>();
  let inLibrary: VideoOpening | null = null;
  let isReleased = false;

  const open = async (): Promise<OpenVideo> => {
    // Only this waits for the archive. A download never holds up the rest of it.
    const found = await archive.run(() => find(archive, id));
    if (isReleased) {
      throw new VideoLibraryError('cancelled');
    }
    if (!found) {
      throw new VideoLibraryError('gone');
    }
    const { durationMs, link, isStored } = found;
    const file = original ? null : archive.uri(id);
    if (file) {
      return { uri: file, durationMs, isCopy: false };
    }
    if (link !== null) {
      if (!videoLibrary) {
        throw new VideoLibraryError('unavailable');
      }
      inLibrary = videoLibrary.open(link, { network });
      listeners.forEach((listener) => inLibrary?.onProgress(listener));
      return openLink(archive, id, inLibrary);
    }
    if (!archive.sync || !isStored) {
      throw new VideoLibraryError('gone');
    }
    if (!network) {
      throw new VideoLibraryError('cloud');
    }
    const uri = await archive.sync.download(id).catch(() => {
      throw new VideoLibraryError('offline');
    });
    return { uri, durationMs, isCopy: false };
  };

  const opening = archive.links.track(id, {
    opened: open().catch((failure: unknown) => {
      // The archive closes with the account, and then nobody is waiting for this any more.
      throw archive.current() ? failure : new VideoLibraryError('cancelled');
    }),
    onProgress: (listener) => {
      listeners.add(listener);
      inLibrary?.onProgress(listener);
    },
    release: () => {
      if (isReleased) {
        return;
      }
      isReleased = true;
      listeners.clear();
      // Whoever stopped listening doesn't want to hear about it either.
      opening.opened.catch(() => undefined);
      inLibrary?.release();
    },
  });
  return opening;
}

async function openLink(archive: Archive, id: string, opening: VideoOpening): Promise<OpenVideo> {
  const lookAgain = () => void archive.links.look([id]).catch(() => {});
  try {
    const video = await opening.opened;
    if (!archive.current()) {
      opening.release();
      throw new VideoLibraryError('cancelled');
    }
    // It can have been edited while Boardsesh was open.
    lookAgain();
    return video;
  } catch (failure) {
    if (failure instanceof VideoLibraryError && (failure.code === 'gone' || failure.code === 'access')) {
      lookAgain();
    }
    throw failure;
  }
}
