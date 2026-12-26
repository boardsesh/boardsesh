import { VideoLibraryError, type VideoOpening } from '../../../modules/video-intake/src/library-contract';
import type { Archive } from './archive';
import { isSameVideo, VideoChanged } from './link-version';
import type { Attempt } from './types';

type Steps<Key, Now> = {
  open: () => VideoOpening;
  /** Which video it was before it is opened. */
  before: Promise<{ key: Key }>;
  /** Asks the phone again once it is open. */
  read: () => Promise<{ key: Key; now: Now }>;
  isSame: (before: Key, now: Key) => boolean;
  onProgress: (fraction: number) => void;
};

/**
 * Opens a video together with what we know about it, both of the same version. A download from iCloud can take
 * minutes, and what comes out is the video from before an edit in the meantime. Then it is opened once more.
 */
export function openSteady<Key, Now>({ open, before, read, isSame, onProgress }: Steps<Key, Now>) {
  let isReleased = false;
  const start = () => {
    const next = open();
    next.onProgress(onProgress);
    return next;
  };
  let opening = start();
  const settle = async () => {
    let { key: known } = await before;
    for (let isAgain = false; ; isAgain = true) {
      const { uri } = await opening.opened;
      const { key, now } = await read();
      // Letting go of it can come after the phone was done.
      if (isReleased) {
        throw new VideoLibraryError('cancelled');
      }
      if (isSame(known, key)) {
        return { uri, now };
      }
      if (isAgain) {
        throw new VideoChanged();
      }
      known = key;
      opening.release();
      opening = start();
    }
  };
  const release = () => {
    isReleased = true;
    opening.release();
  };
  const opened = settle().catch((failure: unknown) => {
    release();
    throw failure;
  });
  return { opened, release };
}

/** Whether a video may come over the network now. It asks the climber when that costs them. */
export type MayFetch = () => Promise<boolean>;

/** What is on the phone opens at once. Only a video that has to be fetched asks first, and a no is a `cancelled`. */
function openAsking(archive: Archive, id: string, mayFetch: MayFetch): VideoOpening {
  const listeners = new Set<(fraction: number) => void>();
  let isReleased = false;
  let opening = archive.openVideo(id, { network: false });
  const open = async () => {
    try {
      return await opening.opened;
    } catch (failure) {
      if (!(failure instanceof VideoLibraryError) || failure.code !== 'cloud') {
        throw failure;
      }
    }
    if (isReleased || !(await mayFetch()) || isReleased) {
      throw new VideoLibraryError('cancelled');
    }
    opening.release();
    opening = archive.openVideo(id, { network: true });
    listeners.forEach((listener) => opening.onProgress(listener));
    return opening.opened;
  };
  return {
    opened: open(),
    onProgress: (listener) => {
      listeners.add(listener);
      opening.onProgress(listener);
    },
    release: () => {
      isReleased = true;
      opening.release();
    },
  };
}

type Known = Pick<Attempt, 'id' | 'link' | 'version'>;

/**
 * The video of an attempt, open until `release`. `now` is the attempt the way it is, when its video is in the
 * phone's library. It is undefined for one that was removed, and for a file in Boardsesh, which never changes.
 */
export function openLatest(
  archive: Archive,
  { id, link, version }: Known,
  onProgress: (fraction: number) => void,
  mayFetch: MayFetch,
) {
  const isLinked = !!(link || version);
  let answer: Promise<boolean> | undefined;
  const askOnce = () => (answer ??= mayFetch());
  return openSteady<string | undefined, Attempt | undefined>({
    open: () => (isLinked ? openAsking(archive, id, askOnce) : archive.openVideo(id, { network: true })),
    before: Promise.resolve({ key: version }),
    read: async () => {
      const now = isLinked ? await archive.links.latest(id) : undefined;
      return { key: now?.version, now };
    },
    isSame: isSameVideo,
    onProgress,
  });
}
