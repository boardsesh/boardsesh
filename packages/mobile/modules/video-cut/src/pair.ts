import { requireOptionalNativeModule } from 'expo-modules-core';
import {
  checkLayers,
  isVideoEditAvailable,
  toVideoCutError,
  VideoCutError,
  type VideoCutOptions,
  type VideoCutResult,
  type VideoLayerImage,
} from './index';

// Two videos drawn into one. iOS has the native half, Android not yet: docs/product/compare-export-native.md says
// what it has to do. It is a plain compositor. Moves, Split and Ghost are worked out before it is called.
//
// The finished video has N = max(1, round(seconds * 30)) frames, and frame n is shown at n / 30. Everything about it
// is worked out for that moment.

/**
 * Shares of a width and a height from the top left, 0 to 1. The edges are not snapped to whole pixels. A platform
 * that has to snap rounds the four edges, and never the width and the height.
 */
export type PairRect = { left: number; top: number; width: number; height: number };

/**
 * One stretch of one video, in seconds. `at` and `seconds` are on the clock of the finished video: it covers
 * `at` up to, and not including, `at + seconds`. The last one also takes every moment after it.
 *
 * `from` and `to` are presentation times of the source, the ones that a player reports, so a video track that starts
 * late counts from the start of the file and not from its first frame. A moment before the first frame shows that
 * first frame, one after the last frame shows the last.
 *
 * The source time at a moment t is `min(to, from + (t - at))`, and what shows is the frame with the largest
 * presentation time that is not later than that plus 1 ms.
 *
 * - `from < to` plays at normal speed: `to - from` is `seconds`, give or take 2 ms.
 * - `from === to` is a hold. Its first output frame moves on to the frame at `from`, which can be later than the last
 *   one that played. After that nothing is read until the next segment.
 * - `from > to` is refused.
 */
export type PairSegment = { at: number; seconds: number; from: number; to: number };

/**
 * How a video lies on the canvas at a moment of the finished one. All six numbers go in a straight line from one
 * keyframe to the next, and stand still before the first and after the last. With two at the same `at`, the later
 * one in the list counts from that moment on.
 */
export type PairKeyframe = {
  at: number;
  /** 0 to 1: 0 is not there, 1 hides what is below. */
  opacity: number;
  /** How far the middle of `frame` is moved: `x` in shares of the canvas width, `y` of its height. */
  x: number;
  y: number;
  /** Around the middle of `frame`. More than 0, and 1 is as it is. */
  scale: number;
  /** Degrees clockwise, around the middle of `frame`. A plain number on the way too: 350 to 10 goes back through 180. */
  turn: number;
};

export type PairSide = {
  /** What `cutVideo` takes: a file in our own folders, or a video from the phone's library that is open now. */
  sourceUri: string;
  /**
   * The part of the picture that shows, before it is flipped. Shares of the upright picture: after the turn or the
   * mirroring that the file asks for, with its clean aperture and pixel shape applied. That is the size that
   * `VideoCutResult` reports for a cut of the whole video.
   *
   * On Android "upright" follows that platform's player and `cut`: the rotation tag is applied, a mirror flag in the
   * container and a clean aperture are not.
   */
  crop: PairRect;
  /**
   * Where on the canvas that part goes. Shares of the canvas, and may reach outside. The crop is stretched to fill it
   * exactly. The two have the same shape to within a pixel, which the plan sees to and nothing here can check.
   */
  frame: PairRect;
  /** Nothing of it is drawn outside of this. It stays where it is when a keyframe moves the picture. */
  clip: PairRect;
  /** Mirrored left to right within `frame`, before a keyframe turns it. */
  flipped: boolean;
  /** At least one. In order, from 0 to the end of the finished video, without a gap. No `from` is before the last `to`. */
  segments: readonly PairSegment[];
  /** In order. None at all, or an empty list, is a video that is opaque and stays in `frame`. */
  keyframes?: readonly PairKeyframe[];
};

/**
 * - Colours: SDR BT.709 in video range, tagged 1-1-1. An HDR source is tone-mapped, every frame of it.
 * - 30 frames a second, H.264 High, no sound track, and nothing of what the sources say about themselves (place,
 *   date, device).
 * - The canvas is black. Then the sides in order, each in its `clip`, then the layers in order. Each goes over what is
 *   there with ordinary source-over on the gamma-encoded values, as a screen does, and not on linear light.
 */
export type PairRequest = {
  /** Even numbers, at most 1080 x 1920 either way up. */
  width: number;
  height: number;
  /** Of the finished video. More than 0, at most 180. */
  seconds: number;
  /** The second one is drawn on top. */
  sides: readonly [PairSide, PairSide];
  /**
   * As in `cutVideo`: PNGs with straight alpha, on the clock of the finished video. They lie over the whole canvas, and
   * no `clip` touches them. At most 64: a mark that moves is one for every place.
   */
  layers: readonly VideoLayerImage[];
  /**
   * What the file may weigh at most, in whole bytes. The bitrate is `min(8_000_000, 0.92 * 8 * maxBytes / seconds)`
   * bits a second, or 8 Mbit/s without a limit. It gives up detail for it, never length. An encoder that still ends up
   * over it resolves with the real `bytes`, and whoever has a limit looks at those.
   */
  maxBytes?: number;
};

type VideoPairNativeModule = {
  reserveCut(): string;
  /** With an id of `reserveCut`. `onCutProgress` says how far it is: frames written out of N. */
  composePair(id: string, request: PairRequest): Promise<VideoCutResult>;
  /**
   * Stops it, also before it began. After the end it does nothing and leaves the finished file alone: this is called
   * after every export, also one that worked.
   */
  cancelCut(id: string): void;
  /**
   * Adds a copy to the phone's photos. Rejects with `ERR_PERMISSION` when the climber said no. Only this function has
   * that code, so it is not a `VideoCutErrorCode`: `saveVideo` below makes it `denied`.
   */
  saveVideo?(uri: string): Promise<void>;
  addListener(
    event: 'onCutProgress',
    listener: (payload: { id: string; fraction: number }) => void,
  ): { remove(): void };
};

export const MOST_PAIR_LAYERS = 64;
export const MOST_PAIR_SECONDS = 180;
/** Frame times are rounded to a file's own clock. */
const SLACK = 0.002;

const nativeModule = requireOptionalNativeModule<Partial<VideoPairNativeModule>>('BoardseshVideoCut');

const canCompose = (native: Partial<VideoPairNativeModule> | null): native is VideoPairNativeModule =>
  typeof native?.composePair === 'function';

/** Whether this build can make one video of two. */
export function isPairExportAvailable(): boolean {
  return canCompose(nativeModule) && isVideoEditAvailable();
}

/** Whether this build can add a video to the phone's photos by itself. */
export function canSaveVideo(): boolean {
  return typeof nativeModule?.saveVideo === 'function';
}

const areNumbers = (...numbers: number[]) => numbers.every(Number.isFinite);

function checkSide({ crop, frame, clip, segments, keyframes = [] }: PairSide, seconds: number): void {
  const rects = [crop, frame, clip];
  if (
    !rects.every(
      (rect) => areNumbers(rect.left, rect.top, rect.width, rect.height) && rect.width > 0 && rect.height > 0,
    )
  ) {
    throw new VideoCutError('ERR_FRAME', 'A video needs a place with a size');
  }
  const isPlace = ({ at, opacity, x, y, scale, turn }: PairKeyframe, index: number) =>
    areNumbers(at, opacity, x, y, scale, turn) &&
    scale > 0 &&
    opacity >= 0 &&
    opacity <= 1 &&
    (index === 0 || at >= keyframes[index - 1].at);
  if (!keyframes.every(isPlace)) {
    throw new VideoCutError('ERR_FRAME', 'Every keyframe needs a place, an opacity from 0 to 1 and its turn in time');
  }
  if (segments.length === 0) {
    throw new VideoCutError('ERR_RANGE', 'A video without parts shows nothing');
  }
  let end = 0;
  let reached = 0;
  for (const { at, seconds: length, from, to } of segments) {
    const isSteady = from === to || (from < to && Math.abs(to - from - length) <= SLACK);
    const follows = Math.abs(at - end) <= SLACK && from >= reached;
    if (!areNumbers(at, length, from, to) || length <= 0 || !isSteady || !follows) {
      throw new VideoCutError('ERR_RANGE', 'The parts of a video have to follow each other at normal speed');
    }
    end = at + length;
    reached = to;
  }
  if (Math.abs(end - seconds) > SLACK) {
    throw new VideoCutError('ERR_RANGE', 'The parts of a video have to fill the finished one');
  }
}

/** What the native side cannot tell from a number that was changed on its way there. */
function checkPair({ width, height, seconds, sides, layers }: PairRequest): void {
  if (![width, height].every((edge) => Number.isInteger(edge) && edge > 0 && edge % 2 === 0)) {
    throw new VideoCutError('ERR_FRAME', 'The canvas needs even edges');
  }
  if (!(seconds > 0 && seconds <= MOST_PAIR_SECONDS + SLACK)) {
    throw new VideoCutError('ERR_RANGE', `The finished video can last ${MOST_PAIR_SECONDS} seconds`);
  }
  checkLayers(layers, MOST_PAIR_LAYERS);
  sides.forEach((side) => checkSide(side, seconds));
}

/**
 * Writes one video of two, as `cutVideo` writes one of one: it rejects only with a `VideoCutError`, leaves no part
 * of a file behind, and the caller owns the file that it resolves to. Progress never goes back.
 *
 * `ERR_SOURCE` is either video that cannot be read, `ERR_CUT` a phone that failed to decode both or to encode the
 * result. `ERR_UNSUPPORTED` is a phone that can never make this video, so another go is no use: an HDR video on one that
 * cannot tone-map it, or an encoder that takes the size neither upright nor on its side. Only Android has that one.
 */
export async function composePair(
  request: PairRequest,
  { onProgress, signal }: VideoCutOptions = {},
): Promise<VideoCutResult> {
  if (!canCompose(nativeModule)) {
    throw new VideoCutError('ERR_UNAVAILABLE', 'One video of two needs a newer build of the app');
  }
  if (signal?.aborted) {
    throw new VideoCutError('ERR_CANCELLED', 'The video is not wanted any more');
  }
  checkPair(request);
  const composer = nativeModule;
  const id = composer.reserveCut();
  const cancel = () => composer.cancelCut(id);
  let furthest = 0;
  const progress = composer.addListener('onCutProgress', (event) => {
    const fraction = Math.min(1, event.fraction);
    if (event.id === id && fraction > furthest) {
      furthest = fraction;
      onProgress?.(fraction);
    }
  });
  signal?.addEventListener('abort', cancel, { once: true });
  try {
    return await composer.composePair(id, request);
  } catch (failure) {
    throw toVideoCutError(failure);
  } finally {
    signal?.removeEventListener('abort', cancel);
    progress.remove();
    // Drops the reservation when the native call was refused before it began.
    cancel();
  }
}

/** `denied`: the climber doesn't let the app add to their photos. */
export async function saveVideo(uri: string): Promise<'saved' | 'denied'> {
  if (!nativeModule?.saveVideo) {
    throw new VideoCutError('ERR_UNAVAILABLE', 'Saving a video needs a newer build of the app');
  }
  try {
    await nativeModule.saveVideo(uri);
    return 'saved';
  } catch (failure) {
    if ((failure as { code?: unknown } | null)?.code === 'ERR_PERMISSION') {
      return 'denied';
    }
    throw toVideoCutError(failure);
  }
}
