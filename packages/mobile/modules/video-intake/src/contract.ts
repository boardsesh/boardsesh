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
  /**
   * The library's own id, for `reopen`. Only on an iPhone, and only for a video that we may read there by now.
   * Nobody is asked for access to get one. Keep it out of logs and crash reports.
   */
  assetId?: string;
};

/** In the order in which they were tapped. */
export type VideoPick = { job: string; items: PickedVideoItem[] };

/**
 * - `access`: we may not read the library any more.
 * - `gone`: it was deleted, or it left the limited selection. The phone doesn't tell these apart.
 *
 * One that is only in iCloud is no reason: `load` fetches it, and rejects with `offline` when it can't.
 */
export type NoReopenReason = 'access' | 'gone';
export type ReopenedItem = { index: number } | { index: number; reason: NoReopenReason };
/** One item for each id, in that order. */
export type ReopenedVideos = { job: string; items: ReopenedItem[] };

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
  /**
   * The job is over: stops it, and deletes its files, except those that were moved elsewhere. Also by the name of a job
   * from before a restart, for what is left of its copies.
   */
  release(job: string): Promise<void>;
  /**
   * Android can end the app behind its picker. That pick is returned here once, to the same owner, within a
   * day. Always null on an iPhone.
   */
  pending(owner: string): Promise<VideoPick | null>;
  /**
   * A job like the one of a pick, with the videos of an earlier one, by their `assetId`. Shows nothing, asks nothing,
   * copies nothing yet, and works after a restart. The files are the ones that the picker gives too: with the edits, and
   * slow motion as it plays in Photos. Then `load`, `cancel` and `release` as usual. A video that goes
   * away afterwards is `lost` in `load`. null where the phone can't: Android and iPhone binaries from before it.
   */
  reopen: ((assetIds: readonly string[]) => Promise<ReopenedVideos>) | null;
  /** At most four times a second for each item, and only when something moved. */
  addProgressListener(listener: (progress: VideoIntakeProgress) => void): { remove(): void };
};
