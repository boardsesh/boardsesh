// The server encodes every video again, and a copy made here costs detail before that. So on Wi-Fi the picked
// video goes up as it is when it can. On mobile data a large one gets a copy of the part that is kept first,
// and only that copy goes up.

import type { videoMadeSmaller } from '@boardsesh/analytics';
import { editOfCut, isFullScreenPortrait, trimLength, type VideoEdit } from '@boardsesh/video-edit';
import type { VideoCutOptions, VideoFrame } from '../../../modules/video-cut/src';
import { cutAgainWhenBack, isPhoneFull, type CutterIO } from './cut-again';
import { MAX_BYTES } from './video-post';

/** On mobile data. Below this, sending the picked video is quicker than waiting for a copy. */
export const COPY_OVER_BYTES = 100 * 1024 * 1024;
/**
 * What a copy may weigh when it goes to Instagram, or up over mobile data. On an iPhone it gets to Reels through
 * the clipboard, and Meta asks for less than 50 MB. An encoder can end up a little over what it was asked for, so
 * it is asked for less. Without a limit a minute at 60 frames a second came to 120 MB and more.
 */
export const COPY_MAX_BYTES = 45_000_000;
/** What a copy may weigh that goes up over Wi-Fi. Instagram never gets one over `COPY_MAX_BYTES`. */
export const COPY_MAX_BYTES_WIFI = 200_000_000;

/** The largest picture the server takes: the same numbers as in `infra/video/encoder/source.py`. */
const MAX_EDGE = 4096;
const MAX_PIXELS = 4096 * 2160;
type Picture = { width: number; height: number };
/** Such as one in 8K. One without a size is not too large, as far as we know. */
const isPictureTooLarge = (picture: Picture | undefined) =>
  picture !== undefined &&
  (Math.max(picture.width, picture.height) > MAX_EDGE || picture.width * picture.height > MAX_PIXELS);

// Encoders can shift the last frame. Compare whole microseconds so a 100 ms
// difference survives rounding from the native API's fractional seconds.
export const matchesCutLength = (actualMs: number, expectedMs: number) =>
  actualMs > 0 && Math.round(Math.abs(actualMs - expectedMs) * 1000) <= 100_000;

type ClipToPost = {
  uri: string;
  /** What Boardsesh gets of the edit: no stickers. */
  edit: VideoEdit;
  /** How long the file is. */
  clipMs: number;
};
export type PickedClip = ClipToPost & {
  bytes: number;
  /** Only an independent export of the approved interval may leave the private library. */
  requireCut?: boolean;
  /** The part of the picture that goes up. The picked video shows more than that, so it never goes in its place. */
  frame?: VideoFrame | null;
  /** What the connection was when they tapped Post. Not known counts as mobile data. */
  isMetered?: boolean;
  /** Its size as it was filmed. Left out when it is not known. */
  picture?: Picture;
};
export type ClipToSend = ClipToPost & {
  /** This phone made the file: only what is kept is in it, and no sound when the climber turned that off. */
  isCut: boolean;
  /** Once the queue has its own copy, or when it won't get one. */
  release: () => void;
};

export type SmallerCopyIO = CutterIO & {
  /** Bytes in a file, or null when it is gone. */
  sizeOf: (uri: string) => number | null;
  discard: (uri: string) => void;
  now: () => number;
  report: (error: unknown) => void;
  count: (copy: Parameters<typeof videoMadeSmaller>[0]) => void;
};

/** No usable copy, and the original cannot be sent in its place. */
export class NoSmallerCopy extends Error {
  readonly reason: 'phone-full' | 'file-gone' | 'not-smaller' | 'wrong-length' | 'not-cropped';

  constructor(reason: NoSmallerCopy['reason']) {
    super(`No smaller copy of the video: ${reason}`);
    this.name = 'NoSmallerCopy';
    this.reason = reason;
  }
}

/**
 * Whether a picked video gets a smaller copy because of its size. On Wi-Fi only one that is too large to go up
 * itself, or whose picture the server would refuse. The phone may have a build that can't make one.
 */
export const needsSmallerCopy = (bytes: number, canCut: boolean, isMetered = true, picture?: Picture) =>
  canCut && (isMetered ? bytes > COPY_OVER_BYTES : bytes > MAX_BYTES || isPictureTooLarge(picture));

/**
 * The file to send for a large video, with the edit that fits it: a smaller copy of what is kept, or the
 * picked video when there is no such copy and it is small enough itself. Null when it was stopped. Rejects
 * with a `NoSmallerCopy` when there is nothing to send. No copy is left behind in any of these.
 *
 * With a `frame` it is the crop that goes up, also when that file is the larger one, or nothing at all. The same
 * goes over Wi-Fi for a picture that the server would refuse.
 */
export async function makeSmallerCopy(
  clip: PickedClip,
  { signal, onProgress }: Required<VideoCutOptions>,
  io: SmallerCopyIO,
): Promise<ClipToSend | null> {
  if (signal.aborted) {
    return null;
  }
  const { isMetered = true } = clip;
  const { trim, muted } = clip.edit;
  const frame = clip.frame ?? undefined;
  const mustCut = clip.requireCut || frame !== undefined || (!isMetered && isPictureTooLarge(clip.picture));
  const request = {
    sourceUri: clip.uri,
    startSeconds: trim.startMs / 1000,
    endSeconds: trim.endMs / 1000,
    muted,
    maxBytes: isMetered ? COPY_MAX_BYTES : COPY_MAX_BYTES_WIFI,
    ...(frame && { frame }),
  };
  let tookMs = 0;
  /** Only the last go counts: not the time they were away. */
  const timed: CutterIO['cut'] = async (...cut) => {
    const startedAt = io.now();
    try {
      return await io.cut(...cut);
    } finally {
      tookMs = io.now() - startedAt;
    }
  };
  const attempt = await cutAgainWhenBack(request, { signal, onProgress }, { cut: timed, app: io.app });

  const { copy } = attempt;
  // A small video that is cut for another reason says nothing about large ones.
  const isCounted = !clip.requireCut && (!mustCut || clip.bytes > COPY_OVER_BYTES);
  const count = (outcome: 'made' | 'kept-original' | 'failed' | 'stopped') =>
    isCounted &&
    io.count({ outcome, fromBytes: clip.bytes, toBytes: copy?.bytes ?? null, clipMs: trimLength(clip.edit), tookMs });
  if (signal.aborted) {
    // It can be finished in the moment they stop it.
    if (copy && copy.uri !== clip.uri) {
      io.discard(copy.uri);
    }
    count('stopped');
    return null;
  }
  if (copy && copy.uri !== clip.uri) {
    const { uri, seconds, bytes } = copy;
    // An encoder may give up size, never shape.
    const isInFrame = !frame || isFullScreenPortrait(copy);
    const clipMs = seconds * 1000;
    if (clip.requireCut && !matchesCutLength(clipMs, trimLength(clip.edit))) {
      io.discard(uri);
      throw new NoSmallerCopy('wrong-length');
    }
    if (isInFrame && seconds > 0 && bytes > 0 && (mustCut || bytes < clip.bytes) && bytes <= MAX_BYTES) {
      count('made');
      return { uri, edit: editOfCut(clip.edit, clipMs), clipMs, isCut: true, release: () => io.discard(uri) };
    }
    io.discard(uri);
  }

  const isOriginalGone = io.sizeOf(clip.uri) === null;
  const isFull = !attempt.copy && isPhoneFull(attempt.error);
  const canSendOriginal = !mustCut && !isOriginalGone && clip.bytes <= MAX_BYTES;
  if (!clip.requireCut && !attempt.copy && !isOriginalGone && !isFull && !attempt.wasAway) {
    io.report(attempt.error);
  }
  if (canSendOriginal) {
    count('kept-original');
    const { uri, edit, clipMs } = clip;
    return { uri, edit, clipMs, isCut: false, release: () => {} };
  }
  if (!clip.requireCut && attempt.copy) {
    io.report(new Error('The smaller copy of a large video was no use'));
  }
  count('failed');
  if (isOriginalGone) {
    throw new NoSmallerCopy('file-gone');
  }
  if (isFull) {
    throw new NoSmallerCopy('phone-full');
  }
  throw new NoSmallerCopy(frame ? 'not-cropped' : 'not-smaller');
}
