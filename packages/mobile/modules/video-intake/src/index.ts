import { requireOptionalNativeModule } from 'expo-modules-core';

/**
 * - `offline`: the phone's library could not fetch the video over the network.
 * - `full`: too little room on the phone. 500 MB always stay free.
 * - `unreadable`: anything else that kept the file from arriving.
 * - `cancelled`: `cancel` or `release` stopped it.
 * - `lost`: the phone no longer lets us read this pick, or there is no such item. Only a new pick helps.
 */
export type VideoLoadErrorCode = 'offline' | 'full' | 'unreadable' | 'cancelled' | 'lost';

/** `busy`: another pick is still open. `unavailable`: the phone could not show its picker. */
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
  /** Stops one load, or all of the job. The videos can still be loaded again. */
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

type VideoIntakeNativeModule = {
  pick(owner: string, limit: number): Promise<VideoPick | null>;
  load(job: string, index: number): Promise<{ uri: string; bytes: number }>;
  cancel(job: string, index: number | null): Promise<void>;
  release(job: string): Promise<void>;
  pending(owner: string): Promise<VideoPick | null>;
  addListener(event: 'onVideoIntakeProgress', listener: (progress: VideoIntakeProgress) => void): { remove(): void };
};

const LOAD_CODES: readonly VideoLoadErrorCode[] = ['offline', 'full', 'unreadable', 'cancelled', 'lost'];
const PICK_CODES: readonly VideoPickErrorCode[] = ['busy', 'unavailable'];

/** Expo puts the text of the native error into the message. A new error leaves all of that behind. */
async function withCodesOnly<Answer, Code extends string>(
  answer: Promise<Answer>,
  codes: readonly Code[],
  otherwise: Code,
): Promise<Answer> {
  try {
    return await answer;
  } catch (failure) {
    const { code } = (failure ?? {}) as { code?: unknown };
    throw new VideoIntakeError(codes.find((known) => known === code) ?? otherwise);
  }
}

function overNative(native: VideoIntakeNativeModule): VideoIntake {
  return {
    pick: ({ owner, limit }) => withCodesOnly(native.pick(owner, limit), PICK_CODES, 'unavailable'),
    load: (job, index) => withCodesOnly(native.load(job, index), LOAD_CODES, 'unreadable'),
    cancel: (job, index) => native.cancel(job, index ?? null),
    release: (job) => native.release(job),
    pending: (owner) => native.pending(owner),
    addProgressListener: (listener) => native.addListener('onVideoIntakeProgress', listener),
  };
}

// Null in a browser, in Expo Go and in every binary built before this module.
const nativeModule = requireOptionalNativeModule<VideoIntakeNativeModule>('BoardseshVideoIntake');

export const videoIntake: VideoIntake | null = nativeModule ? overNative(nativeModule) : null;
