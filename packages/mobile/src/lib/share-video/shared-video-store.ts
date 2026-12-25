// The videos that other apps shared with us, by id. In memory, and outside React: signing in replaces the
// whole screen tree, and a route's address is written to logs and to analytics, where a file's name has no
// business. What is in a video's file is up to receive-video.ts.

/** Why there is no video to choose a climb for. */
export type SharedVideoProblem =
  | 'several'
  | 'too-large'
  | 'phone-full'
  | 'unreadable'
  /** The app was closed while it was being copied. */
  | 'interrupted';

export type SharedVideo = {
  id: string;
  arrivedMs: number;
  stage:
    | { kind: 'copying' }
    | { kind: 'ready'; uri: string; bytes: number }
    | { kind: 'failed'; problem: SharedVideoProblem }
    /** Posted, or kept by Compare. Somebody else looks after the file now. */
    | { kind: 'used' };
  /** Nobody was signed in when it came, so it is for whoever signs in next. */
  isUnclaimed: boolean;
  /** "Which climb?" has been opened for it. */
  isOpened: boolean;
};

let videos: ReadonlyMap<string, SharedVideo> = new Map();
const listeners = new Set<() => void>();

function replace(next: ReadonlyMap<string, SharedVideo>) {
  videos = next;
  for (const listener of listeners) {
    listener();
  }
}

export function subscribeSharedVideos(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export const allSharedVideos = (): SharedVideo[] => [...videos.values()];
export const getSharedVideo = (id: string): SharedVideo | null => videos.get(id) ?? null;
/** The one that is still waiting for its screen. There is never more than one. */
export const getUnopenedVideo = (): SharedVideo | null => allSharedVideos().find(({ isOpened }) => !isOpened) ?? null;
/** On Android a restart of the app's JavaScript ends the copy, and the other app's file can't be asked for again. */
export const isCopyingSharedVideo = (): boolean => allSharedVideos().some(({ stage }) => stage.kind === 'copying');

/** Calls back once, when "Which climb?" opens for a video that it wasn't open for yet. */
export function onceSharedVideoOpens(listener: () => void): () => void {
  const opened = () => allSharedVideos().filter(({ isOpened }) => isOpened);
  const before = new Set(opened().map(({ id }) => id));
  const stop = subscribeSharedVideos(() => {
    if (opened().some(({ id }) => !before.has(id))) {
      stop();
      listener();
    }
  });
  return stop;
}

export const putSharedVideo = (video: SharedVideo) => replace(new Map(videos).set(video.id, video));

/** Does nothing for a video that has been dropped in the meantime. */
export function changeSharedVideo(id: string, change: Partial<Omit<SharedVideo, 'id'>>): void {
  const video = videos.get(id);
  if (video) {
    putSharedVideo({ ...video, ...change });
  }
}

export function forgetSharedVideo(id: string): void {
  if (videos.has(id)) {
    replace(new Map([...videos].filter(([known]) => known !== id)));
  }
}
