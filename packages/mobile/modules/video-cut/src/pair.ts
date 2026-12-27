import { requireOptionalNativeModule } from 'expo-modules-core';
import {
  isVideoEditAvailable,
  toVideoCutError,
  VideoCutError,
  type VideoCutOptions,
  type VideoCutResult,
  type VideoLayerImage,
} from './index';

// Two videos drawn into one. No build has the native half yet: docs/product/compare-export-native.md says what
// it has to do. It is a plain compositor. Moves, Split and Ghost are worked out before it is called.

/** Shares of a width and a height from the top left, 0 to 1. */
export type PairRect = { left: number; top: number; width: number; height: number };

/**
 * One stretch of one video, in seconds. `at` and `seconds` are on the clock of the finished video, `from` and
 * `to` in the source file, from its first frame. `from === to` holds the frame that is on screen at that moment.
 * Otherwise it plays at normal speed: `to - from` is `seconds`, give or take 2 ms.
 */
export type PairSegment = { at: number; seconds: number; from: number; to: number };

/**
 * How a video lies on the canvas at a moment of the finished one. Everything glides in a straight line from one
 * keyframe to the next. The first also counts before it, the last after it.
 */
export type PairKeyframe = {
  at: number;
  /** 0 is not there, 1 hides what is below. */
  opacity: number;
  /** How far the middle of `frame` is moved: `x` in shares of the canvas width, `y` of its height. */
  x: number;
  y: number;
  /** Around the middle of `frame`, 1 is as it is. */
  scale: number;
  /** Degrees clockwise, around the middle of `frame`. */
  turn: number;
};

export type PairSide = {
  /** What `cutVideo` takes: a file in our own folders, or a video from the phone's library that is open now. */
  sourceUri: string;
  /** The part of the picture that shows. Shares of the source the way it is watched, so upright, and not flipped yet. */
  crop: PairRect;
  /** Where on the canvas that part goes. It fills it, and has its shape. Shares of the canvas, and may reach outside. */
  frame: PairRect;
  /** Nothing of it is drawn outside of this. It stays where it is when a keyframe moves the picture. */
  clip: PairRect;
  /** Mirrored left to right within `frame`, before a keyframe turns it. */
  flipped: boolean;
  /** In order, from 0 to the end of the finished video, without a gap. `from` never goes back. At least one. */
  segments: readonly PairSegment[];
  /** In order. Without any it is opaque and stays in `frame`. */
  keyframes?: readonly PairKeyframe[];
};

/**
 * - Colours: SDR BT.709. An HDR source is tone-mapped, every frame of it, also the first one after a hold.
 * - 30 frames a second, H.264 High, 8 Mbit/s or what fits `maxBytes`, no sound track, and nothing of what the
 *   sources say about themselves (place, date, device).
 * - The canvas is black. Then the sides in order, each in its `clip`, then the layers in order.
 */
export type PairRequest = {
  /** Even numbers, at most 1080 x 1920 either way up. */
  width: number;
  height: number;
  /** Of the finished video. More than 0, at most 180. */
  seconds: number;
  /** The second one is drawn on top. */
  sides: readonly [PairSide, PairSide];
  /** As in `cutVideo`, on the clock of the finished video. At most 64: a mark that moves is one for every place. */
  layers: readonly VideoLayerImage[];
  /** About what the file may weigh, in whole bytes. It gives up detail for it, never length. */
  maxBytes?: number;
};

type VideoPairNativeModule = {
  reserveCut(): string;
  /** With an id of `reserveCut`. `cancelCut` stops it, and `onCutProgress` says how far it is. */
  composePair(id: string, request: PairRequest): Promise<VideoCutResult>;
  cancelCut(id: string): void;
  /** Adds a copy to the phone's photos. Rejects with `ERR_PERMISSION` when the climber said no. */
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
  if (
    !keyframes.every(({ at, opacity, x, y, scale, turn }) => areNumbers(at, opacity, x, y, scale, turn) && scale > 0)
  ) {
    throw new VideoCutError('ERR_FRAME', 'A keyframe is not a place');
  }
  let end = 0;
  for (const { at, seconds: length, from, to } of segments) {
    const plays = from === to || Math.abs(to - from - length) <= SLACK;
    if (!areNumbers(at, length, from, to) || from < 0 || length <= 0 || !plays || Math.abs(at - end) > SLACK) {
      throw new VideoCutError('ERR_RANGE', 'The parts of a video have to follow each other at normal speed');
    }
    end = at + length;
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
  if (layers.length > MOST_PAIR_LAYERS) {
    throw new VideoCutError('ERR_LAYER', `A video can have ${MOST_PAIR_LAYERS} layers, not ${layers.length}`);
  }
  sides.forEach((side) => checkSide(side, seconds));
}

/**
 * Writes one video of two, as `cutVideo` writes one of one: it rejects only with a `VideoCutError`, leaves no part
 * of a file behind, and the caller owns the file that it resolves to. Progress never goes back.
 *
 * `ERR_SOURCE` is either video that cannot be read, `ERR_CUT` a phone that cannot decode both or encode the result.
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
