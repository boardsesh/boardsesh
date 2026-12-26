/**
 * - `offline`: the phone's library could not fetch the video over the network.
 * - `full`: too little room on the phone. Android stops a copy that would leave less than 500 MB free, and looks
 *   again every 64 MB. An iPhone doesn't say how large a video is, so there 500 MB have to be free at the start,
 *   and the video itself can use them.
 * - `unreadable`: anything else that kept the file from arriving.
 * - `cancelled`: `cancel` or `release` stopped it.
 * - `lost`: the phone no longer lets us read this pick, or there is no such item. Only a new pick helps.
 */
export type VideoLoadErrorCode = 'offline' | 'full' | 'unreadable' | 'cancelled' | 'lost';

/** `busy`: another pick is still open. `unavailable`: anything else, such as a picker that could not be shown. */
export type VideoPickErrorCode = 'busy' | 'unavailable';

/** The code is all there is. Names of files and errors of the system stay on the native side. */
export class VideoIntakeError<Code extends string = VideoLoadErrorCode | VideoPickErrorCode> extends Error {
  readonly code: Code;

  constructor(code: Code) {
    super(code);
    this.name = 'VideoIntakeError';
    this.code = code;
  }
}

/** What is missing is unknown. An iPhone says nothing about a video before it is loaded. */
export type PickedVideoItem = {
  index: number;
  bytes?: number;
  takenMs?: number;
  durationMs?: number;
};

/** In the order in which they were tapped. */
export type VideoPick = { job: string; items: PickedVideoItem[] };

/** null is unknown. An iPhone never knows the bytes, and starts at about 0.01 before anything has moved. */
export type VideoIntakeProgress = {
  job: string;
  index: number;
  fraction: number | null;
  bytes: number | null;
};

export type VideoIntake = {
  /**
   * Opens the phone's own picker and answers as soon as it is closed, before any file is copied. null when it
   * was dismissed. `owner` is an opaque account key. `limit` is at least 1, and Android can allow fewer.
   */
  pick(options: { owner: string; limit: number }): Promise<VideoPick | null>;
  /**
   * Copies one video into the cache folder. Order, concurrency and retries are the caller's. Asking again for
   * an item that is still loading waits for the same file. Rejects only with a `VideoLoadErrorCode`.
   */
  load(job: string, index: number): Promise<{ uri: string; bytes: number }>;
  /**
   * Stops one load, or all of the job. The videos can still be loaded again. This one, `release` and `pending`
   * are not expected to fail. If they do, it is with `unavailable`.
   */
  cancel(job: string, index?: number): Promise<void>;
  /** The job is over: stops it, and deletes its files, except those that were moved elsewhere. */
  release(job: string): Promise<void>;
  /**
   * Android can end the app behind its picker. That pick is returned here once, to the same owner, within a
   * day. Always null on an iPhone.
   */
  pending(owner: string): Promise<VideoPick | null>;
  /** At most four times a second for each item, and only when something moved. */
  addProgressListener(listener: (progress: VideoIntakeProgress) => void): { remove(): void };
};
