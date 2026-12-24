// A camera can fill 500 MB with 45 seconds. Before a large video is sent, the phone makes a copy of the
// part that is kept, at the size the server would make of it anyway. Only that copy goes up.

import type { videoMadeSmaller } from '@boardsesh/analytics';
import { editOfCut, trimLength, type VideoEdit } from '@boardsesh/video-edit';
import type {
  VideoCutErrorCode,
  VideoCutOptions,
  VideoCutRequest,
  VideoCutResult,
} from '../../../modules/video-cut/src';
import { MAX_BYTES } from './video-post';

/** Below this, sending the picked video is quicker than waiting for a copy. */
export const COPY_OVER_BYTES = 100 * 1024 * 1024;
/** iOS stops the work when the app goes to the background. The first go, and at most two more. */
const MOST_GOES = 3;

type ClipToPost = {
  uri: string;
  /** What Boardsesh gets of the edit: no stickers. */
  edit: VideoEdit;
  /** How long the file is. */
  clipMs: number;
};
export type PickedClip = ClipToPost & { bytes: number };
/** `release` once the queue has its own copy, or when it won't get one. */
export type ClipToSend = ClipToPost & { release: () => void };

export type SmallerCopyIO = {
  cut: (request: VideoCutRequest, options: VideoCutOptions) => Promise<VideoCutResult>;
  /** Bytes in a file, or null when it is gone. */
  sizeOf: (uri: string) => number | null;
  discard: (uri: string) => void;
  app: {
    /** On the screen, with nothing of the phone's own over it. */
    isActive: () => boolean;
    /** Tells when that may have changed. Returns the way to stop. */
    subscribe: (changed: () => void) => () => void;
  };
  now: () => number;
  report: (error: unknown) => void;
  count: (copy: Parameters<typeof videoMadeSmaller>[0]) => void;
};

/** There is no copy, and the picked video is too large to send in its place. */
export class NoSmallerCopy extends Error {
  readonly reason: 'phone-full' | 'file-gone' | 'not-smaller';

  constructor(reason: NoSmallerCopy['reason']) {
    super(`No smaller copy of the video: ${reason}`);
    this.name = 'NoSmallerCopy';
    this.reason = reason;
  }
}

type Attempt = { copy: VideoCutResult } | { copy: null; error: unknown; wasAway: boolean };

const isFull = (error: unknown) =>
  (error as { code?: VideoCutErrorCode } | null)?.code === ('ERR_NO_SPACE' satisfies VideoCutErrorCode);

/** Whether a picked video gets a smaller copy at all. The phone may have a build that can't make one. */
export const needsSmallerCopy = (bytes: number, canCut: boolean) => canCut && bytes > COPY_OVER_BYTES;

function comesBack(app: SmallerCopyIO['app'], signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const look = () => {
      if (signal.aborted || app.isActive()) {
        stopWatching();
        signal.removeEventListener('abort', look);
        resolve();
      }
    };
    const stopWatching = app.subscribe(look);
    signal.addEventListener('abort', look);
    look();
  });
}

async function cutOnce(
  { uri, edit }: PickedClip,
  { signal, onProgress }: Required<VideoCutOptions>,
  { cut, app }: SmallerCopyIO,
): Promise<Attempt> {
  let wasAway = !app.isActive();
  const stopWatching = app.subscribe(() => {
    wasAway ||= !app.isActive();
  });
  try {
    const { trim, muted } = edit;
    const request = { sourceUri: uri, startSeconds: trim.startMs / 1000, endSeconds: trim.endMs / 1000, muted };
    return { copy: await cut(request, { signal, onProgress }) };
  } catch (error) {
    return { copy: null, error, wasAway: wasAway || !app.isActive() };
  } finally {
    stopWatching();
  }
}

/**
 * The file to send for a large video, with the edit that fits it: a smaller copy of what is kept, or the
 * picked video when there is no such copy and it is small enough itself. Null when it was stopped. Rejects
 * with a `NoSmallerCopy` when there is nothing to send. No copy is left behind in any of these.
 */
export async function makeSmallerCopy(
  clip: PickedClip,
  { signal, onProgress }: Required<VideoCutOptions>,
  io: SmallerCopyIO,
): Promise<ClipToSend | null> {
  let tookMs = 0;
  const tryIt = async () => {
    const startedAt = io.now();
    onProgress(0);
    const attempt = await cutOnce(clip, { signal, onProgress }, io);
    tookMs = io.now() - startedAt;
    return attempt;
  };
  if (signal.aborted) {
    return null;
  }
  let attempt = await tryIt();
  const wasCutOff = () => !signal.aborted && !attempt.copy && attempt.wasAway && !isFull(attempt.error);
  for (let goes = 1; goes < MOST_GOES && wasCutOff(); goes += 1) {
    await comesBack(io.app, signal);
    if (signal.aborted) {
      break;
    }
    attempt = await tryIt();
  }

  const { copy } = attempt;
  const count = (outcome: 'made' | 'kept-original' | 'failed' | 'stopped') =>
    io.count({ outcome, fromBytes: clip.bytes, toBytes: copy?.bytes ?? null, clipMs: trimLength(clip.edit), tookMs });
  if (signal.aborted) {
    // It can be finished in the moment they stop it.
    if (copy) {
      io.discard(copy.uri);
    }
    count('stopped');
    return null;
  }
  if (copy) {
    const { uri, seconds, bytes } = copy;
    if (seconds > 0 && bytes > 0 && bytes < clip.bytes && bytes <= MAX_BYTES) {
      count('made');
      const clipMs = seconds * 1000;
      return { uri, edit: editOfCut(clip.edit, clipMs), clipMs, release: () => io.discard(uri) };
    }
    io.discard(uri);
  }

  const isOriginalGone = io.sizeOf(clip.uri) === null;
  const isPhoneFull = !attempt.copy && isFull(attempt.error);
  const canSendOriginal = !isOriginalGone && clip.bytes <= MAX_BYTES;
  if (!attempt.copy && !isOriginalGone && !isPhoneFull && !attempt.wasAway) {
    io.report(attempt.error);
  }
  if (canSendOriginal) {
    count('kept-original');
    const { uri, edit, clipMs } = clip;
    return { uri, edit, clipMs, release: () => {} };
  }
  if (attempt.copy) {
    io.report(new Error('The smaller copy of a large video was no use'));
  }
  count('failed');
  if (isOriginalGone) {
    throw new NoSmallerCopy('file-gone');
  }
  throw new NoSmallerCopy(isPhoneFull ? 'phone-full' : 'not-smaller');
}
