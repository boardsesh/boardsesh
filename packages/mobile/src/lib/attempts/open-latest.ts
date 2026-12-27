import { VideoLibraryError, type VideoOpening } from '../../../modules/video-intake/src/library-contract';
import type { Archive } from './archive';
import { isSameVideo, sameLinkedSource, VideoChanged, type LinkedSource } from './link-version';
import type { Attempt } from './types';

type Steps<Key, Now> = {
  open: () => VideoOpening;
  /** A preview can follow edits. A confirmed upload is only for the original selection. */
  onChange?: 'reopen' | 'reject';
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
export function openSteady<Key, Now>({ open, before, read, isSame, onProgress, onChange }: Steps<Key, Now>) {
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
      if (isAgain || onChange === 'reject') {
        throw new VideoChanged();
      }
      known = key;
      opening.release();
      opening = start();
    }
  };
  // Whoever stops an opening hears that it failed, and lets go of it again.
  const release = () => {
    if (!isReleased) {
      isReleased = true;
      opening.release();
    }
  };
  const opened = settle().catch((failure: unknown) => {
    release();
    throw failure;
  });
  return { opened, release };
}

/**
 * Whether a video may come over the network now. It asks the climber when that costs them, but not once `isWanted`
 * says that they went somewhere else.
 */
export type MayFetch = (isWanted?: () => boolean) => Promise<boolean>;

/**
 * What is on the phone opens at once. Only a video that has to come from the climber's photos asks first, and a no
 * is a `cancelled`. It asks the archive, because one that was filmed here can have become a link since. Without
 * `mayFetch` nothing comes over the network, and one that would have to is a `cloud`.
 */
function openAsking(archive: Archive, id: string, mayFetch: MayFetch | null): VideoOpening {
  const listeners = new Set<(fraction: number) => void>();
  let isReleased = false;
  let opening = archive.openVideo(id, { network: false });
  const open = async () => {
    try {
      return await opening.opened;
    } catch (failure) {
      if (!mayFetch || !(failure instanceof VideoLibraryError) || failure.code !== 'cloud') {
        throw failure;
      }
    }
    const [now] = await archive.run(() => archive.catalog.byIds([id]));
    if (isReleased || (now?.link && !(await mayFetch(() => !isReleased))) || isReleased) {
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

type Known = Pick<Attempt, 'id'> & LinkedSource;

/**
 * The video of an attempt, open until `release`. `now` is the attempt the way it is, when its video is in the
 * phone's library. It is undefined for one that was removed, and for a file in Boardsesh, which never changes.
 */
export function openLatest(
  archive: Archive,
  before: Known,
  onProgress: (fraction: number) => void,
  /** Null for a video that nobody asked for yet: then only what is on the phone opens. */
  mayFetch: MayFetch | null,
  onChange: 'reopen' | 'reject' = 'reopen',
) {
  const { id } = before;
  let answer: Promise<boolean> | undefined;
  const askOnce: MayFetch = (isWanted) => (answer ??= mayFetch ? mayFetch(isWanted) : Promise.resolve(false));
  return openSteady<LinkedSource | undefined, Attempt | undefined>({
    open: () => openAsking(archive, id, mayFetch && askOnce),
    onChange,
    before: Promise.resolve({ key: before }),
    read: async () => {
      const now = await archive.links.latest(id);
      return now?.link ? { key: now, now } : { key: undefined, now: undefined };
    },
    isSame: (known, now) => {
      // A saved comparison persists only the version. Its first opening has no in-memory item.
      if (!known?.libraryItem || !now) {
        return isSameVideo(known?.version, now?.version);
      }
      return sameLinkedSource(known, now);
    },
    onProgress,
  });
}
