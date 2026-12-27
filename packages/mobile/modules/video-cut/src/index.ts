import { requireOptionalNativeModule } from 'expo-modules-core';
import type { RefObject } from 'react';
import { findNodeHandle, type ViewInstance } from 'react-native';

/**
 * - `ERR_SOURCE`: not a readable video inside the app's own cache or documents folder.
 * - `ERR_RANGE`: the start is not before the end, or the range is outside the clip or holds no picture.
 * - `ERR_CANCELLED`: the signal was aborted.
 * - `ERR_NO_SPACE`: the phone ran out of space while writing.
 * - `ERR_CUT`: the phone could not decode or encode this clip.
 * - `ERR_UNSUPPORTED`: this phone can never make this video. Only `composePair` has it: see pair.ts.
 * - `ERR_FRAME`: the frame has an odd edge, is larger than 1080 x 1920 either way up, its focus is not 0 to 1, or
 *   its zoom is below 1.
 * - `ERR_LAYER`: a picture is missing, broken or outside the app's own folders, a layer's numbers make no
 *   sense, or there are more than 20. The opening counts as one of them. The cut fails rather than leave one out.
 * - `ERR_SNAPSHOT`: the view has no size yet, is gone, or holds something that cannot be drawn, or its
 *   picture could not be made or written.
 * - `ERR_UNAVAILABLE`: this build cannot do it. Check `isVideoCutAvailable()` first, `isVideoEditAvailable()`
 *   for a frame, layers or a snapshot, `isVideoOpeningAvailable()` for an opening, and `isVideoZoomAvailable()` for
 *   a zoom.
 */
export type VideoCutErrorCode =
  | 'ERR_SOURCE'
  | 'ERR_RANGE'
  | 'ERR_CANCELLED'
  | 'ERR_NO_SPACE'
  | 'ERR_CUT'
  | 'ERR_UNSUPPORTED'
  | 'ERR_FRAME'
  | 'ERR_LAYER'
  | 'ERR_SNAPSHOT'
  | 'ERR_UNAVAILABLE';

/** The size of the finished video, and how the clip sits in it. */
export type VideoFrame = {
  /** Even numbers, at most 1080 x 1920 either way up. */
  width: number;
  height: number;
  /** `fill` crops the clip, `fit` shows all of it on black. */
  fit: 'fill' | 'fit';
  /** 0 to 1: the part of the clip that stays in view with `fill`. 0.5 is the middle. */
  focusX: number;
  focusY: number;
  /**
   * From 1: how much larger than `fill` makes the clip, around the focus. Without one it is 1. The phone stops at 2,
   * and before fewer than 540 of the clip's own pixels are left across the frame: `zoomFor()` in
   * `@boardsesh/video-edit` says where. `fit` has no use for it. More than 1 needs `isVideoZoomAvailable()`.
   */
  zoom?: number;
};

/** A picture burned into the video. Places and sizes are shares of the finished frame. */
export type VideoLayerImage = {
  /** The `file://` URI of a PNG in the app's cache or documents folder, see-through where it should be. */
  imageUri: string;
  /** The middle of the picture, 0 to 1 from the top left. May lie outside the frame. */
  centerX: number;
  centerY: number;
  /** Share of the frame's width. The height follows the picture. */
  width: number;
  /** Clockwise. */
  rotationDegrees: number;
  /**
   * From the start of the cut, not of the clip. Times outside the cut are fine: the layer shows for
   * the part that overlaps, and not at all when there is none.
   */
  startSeconds: number;
  /** The layer is gone from this moment on. null keeps it up to the last frame. */
  endSeconds: number | null;
};

/** A picture that fills the frame before the clip starts. It makes the copy longer, and there is no sound during it. */
export type VideoOpening = {
  /** Like `imageUri` of a layer. All of it shows, on black where it leaves room. */
  imageUri: string;
  /** More than 0, at most 10. */
  seconds: number;
};

export type VideoCutRequest = {
  /** A `file://` URI in the app's cache or documents folder. */
  sourceUri: string;
  startSeconds: number;
  endSeconds: number;
  muted: boolean;
  /**
   * About what the copy may weigh, in whole bytes. The phone gives up detail for it, never length. A picture
   * that needs more ends up over it, and a build from before the limit leaves it out, so go by `bytes` of the
   * result.
   */
  maxBytes?: number;
  /** Without one the clip keeps its own shape. Needs `isVideoEditAvailable()`. */
  frame?: VideoFrame;
  /** Drawn in order, the last one on top. At most 20. Needs `isVideoEditAvailable()`. */
  layers?: readonly VideoLayerImage[];
  /** The clip, its sound and the times of the `layers` all start after it. Needs `isVideoOpeningAvailable()`. */
  opening?: VideoOpening;
};

export type VideoCutOptions = {
  /** Called a few times a second with 0 to 1, never going back. */
  onProgress?: (fraction: number) => void;
  signal?: AbortSignal;
};

export type VideoCutResult = {
  /** A new .mp4 in the cache folder. The caller owns it and deletes it. */
  uri: string;
  /** With the opening. Shorter than the request when part of it had sound but no picture. */
  seconds: number;
  /** Upright size, so a portrait clip is taller than it is wide. */
  width: number;
  height: number;
  bytes: number;
};

export type ViewSnapshot = {
  /** A new .png in the cache folder. The caller owns it and deletes it. */
  uri: string;
  width: number;
  height: number;
};

export class VideoCutError extends Error {
  readonly code: VideoCutErrorCode;

  constructor(code: VideoCutErrorCode, message: string) {
    super(message);
    this.name = 'VideoCutError';
    this.code = code;
  }
}

type VideoCutNativeModule = {
  reserveCut(): string;
  /** For the cut with this id. The first builds with a cutter don't have it. */
  limitCut?(id: string, maxBytes: number): void;
  /** For the edit with this id. Builds from before the opening don't have it. */
  openWith?(id: string, imageUri: string, seconds: number): void;
  /** For the frame of the edit with this id. Builds from before the zoom don't have it. */
  zoomTo?(id: string, zoom: number): void;
  cut(id: string, sourceUri: string, start: number, end: number, muted: boolean): Promise<VideoCutResult>;
  cancelCut(id: string): void;
  addListener(
    event: 'onCutProgress',
    listener: (payload: { id: string; fraction: number }) => void,
  ): {
    remove(): void;
  };
};

/** What a build that can only cut doesn't have. */
type VideoEditNativeModule = {
  edit(
    id: string,
    sourceUri: string,
    start: number,
    end: number,
    muted: boolean,
    frame: (Omit<VideoFrame, 'fit' | 'zoom'> & { fill: boolean }) | null,
    layers: readonly VideoLayerImage[],
  ): Promise<VideoCutResult>;
  snapshotView(tag: number, width: number): Promise<ViewSnapshot>;
};

const NATIVE_CODES: readonly VideoCutErrorCode[] = [
  'ERR_SOURCE',
  'ERR_RANGE',
  'ERR_CANCELLED',
  'ERR_NO_SPACE',
  'ERR_CUT',
  'ERR_UNSUPPORTED',
  'ERR_FRAME',
  'ERR_LAYER',
  'ERR_SNAPSHOT',
];
const MAX_LAYERS = 20;
const MAX_OPENING_SECONDS = 10;

// Null in a browser, in Expo Go and in every binary built before this module.
const nativeModule = requireOptionalNativeModule<VideoCutNativeModule & Partial<VideoEditNativeModule>>(
  'BoardseshVideoCut',
);

export function isVideoCutAvailable(): boolean {
  return typeof nativeModule?.cut === 'function' && typeof nativeModule.reserveCut === 'function';
}

function canEdit(native: Partial<VideoEditNativeModule> | null): native is VideoEditNativeModule {
  return typeof native?.edit === 'function' && typeof native.snapshotView === 'function';
}

/** Whether this build also takes a `frame` and `layers`, and can turn a view into a picture. */
export function isVideoEditAvailable(): boolean {
  return isVideoCutAvailable() && canEdit(nativeModule);
}

/** Whether this build also takes an `opening`. */
export function isVideoOpeningAvailable(): boolean {
  return isVideoEditAvailable() && typeof nativeModule?.openWith === 'function';
}

/** Whether this build also takes a `zoom` in the `frame`. */
export function isVideoZoomAvailable(): boolean {
  return isVideoEditAvailable() && typeof nativeModule?.zoomTo === 'function';
}

/** What the native side rejected with, as an error of ours. */
export function toVideoCutError(failure: unknown, otherwise: VideoCutErrorCode = 'ERR_CUT'): VideoCutError {
  const { code, message } = (failure ?? {}) as { code?: unknown; message?: unknown };
  return new VideoCutError(
    NATIVE_CODES.find((known) => known === code) ?? otherwise,
    typeof message === 'string' ? message : 'The video could not be cut',
  );
}

/** What the native side cannot tell: a NaN or a fraction is refused or changed on its way there. */
function checkEdit(frame: VideoFrame | undefined, layers: readonly VideoLayerImage[]): void {
  if (frame) {
    const isShare = (share: number) => share >= 0 && share <= 1;
    if (![frame.width, frame.height].every(Number.isInteger) || ![frame.focusX, frame.focusY].every(isShare)) {
      throw new VideoCutError('ERR_FRAME', 'The frame needs whole edges and a focus from 0 to 1');
    }
    if (frame.zoom !== undefined && !(Number.isFinite(frame.zoom) && frame.zoom >= 1)) {
      throw new VideoCutError('ERR_FRAME', 'The zoom starts at 1');
    }
  }
  checkLayers(layers, MAX_LAYERS);
}

/** The same for the pictures alone, of which a phone takes only so many. */
export function checkLayers(layers: readonly VideoLayerImage[], most: number): void {
  if (layers.length > most) {
    throw new VideoCutError('ERR_LAYER', `A video can have ${most} layers, not ${layers.length}`);
  }
  layers.forEach(({ centerX, centerY, width, rotationDegrees, startSeconds, endSeconds }, index) => {
    const isPlaced = [centerX, centerY, width, rotationDegrees, startSeconds].every(Number.isFinite) && width > 0;
    if (!isPlaced || (endSeconds !== null && !(Number.isFinite(endSeconds) && endSeconds > startSeconds))) {
      throw new VideoCutError('ERR_LAYER', `Layer ${index + 1} needs a place, a width and an end after its start`);
    }
  });
}

function checkOpening({ seconds }: VideoOpening): void {
  if (!(seconds > 0 && seconds <= MAX_OPENING_SECONDS)) {
    throw new VideoCutError('ERR_LAYER', `The opening needs a length up to ${MAX_OPENING_SECONDS} seconds`);
  }
}

/**
 * Writes a re-encoded copy of `startSeconds` to `endSeconds`. Rejects only with
 * a `VideoCutError`, and the caller never has a partial file to delete. On Android
 * an abort settles once the native work has stopped. On iOS it doesn't wait for
 * that: the export stops and deletes its file just after, so for a moment it can
 * overlap with the next one. An abort that arrives after the file is finished
 * resolves as usual, so the caller always learns about a file it has to delete.
 *
 * With a `frame`, `layers` or an `opening` the copy gets that shape and those pictures. A build
 * that does not know one of them, or the `zoom` of a frame, rejects with `ERR_UNAVAILABLE`, and never leaves it out.
 */
export async function cutVideo(
  { sourceUri, startSeconds, endSeconds, muted, maxBytes, frame, layers = [], opening }: VideoCutRequest,
  { onProgress, signal }: VideoCutOptions = {},
): Promise<VideoCutResult> {
  if (!nativeModule || !isVideoCutAvailable()) {
    throw new VideoCutError('ERR_UNAVAILABLE', 'Cutting a video needs a newer build of the app');
  }
  const isEdit = frame !== undefined || layers.length > 0 || opening !== undefined;
  const editor = isEdit && canEdit(nativeModule) ? nativeModule : null;
  if ((isEdit && !editor) || (opening && !isVideoOpeningAvailable())) {
    throw new VideoCutError('ERR_UNAVAILABLE', 'Drawing on a video needs a newer build of the app');
  }
  // 1 is what every build does anyway, so only another one is handed over.
  const zoom = frame?.fit === 'fill' ? (frame.zoom ?? 1) : 1;
  if (zoom !== 1 && !isVideoZoomAvailable()) {
    throw new VideoCutError('ERR_UNAVAILABLE', 'Zooming in on a video needs a newer build of the app');
  }
  if (signal?.aborted) {
    throw new VideoCutError('ERR_CANCELLED', 'The cut was cancelled');
  }
  if (
    !Number.isFinite(startSeconds) ||
    !Number.isFinite(endSeconds) ||
    startSeconds < 0 ||
    endSeconds <= startSeconds
  ) {
    throw new VideoCutError('ERR_RANGE', 'The start must be at or after 0 and before the end');
  }
  checkEdit(frame, layers);
  if (opening) {
    checkOpening(opening);
  }

  const cutter = nativeModule;
  const id = cutter.reserveCut();
  const cancel = () => cutter.cancelCut(id);
  let furthest = 0;
  // Every running cut sends the same event, so each call keeps only its own id.
  const progress = onProgress
    ? cutter.addListener('onCutProgress', (event) => {
        const fraction = Math.min(1, event.fraction);
        if (event.id === id && fraction > furthest) {
          furthest = fraction;
          onProgress(fraction);
        }
      })
    : null;
  signal?.addEventListener('abort', cancel, { once: true });
  try {
    if (maxBytes !== undefined) {
      cutter.limitCut?.(id, maxBytes);
    }
    if (opening) {
      cutter.openWith?.(id, opening.imageUri, opening.seconds);
    }
    if (zoom !== 1) {
      cutter.zoomTo?.(id, zoom);
    }
    if (!editor) {
      return await cutter.cut(id, sourceUri, startSeconds, endSeconds, muted);
    }
    const shape = frame
      ? {
          width: frame.width,
          height: frame.height,
          fill: frame.fit === 'fill',
          focusX: frame.focusX,
          focusY: frame.focusY,
        }
      : null;
    return await editor.edit(id, sourceUri, startSeconds, endSeconds, muted, shape, layers);
  } catch (failure) {
    throw toVideoCutError(failure);
  } finally {
    signal?.removeEventListener('abort', cancel);
    progress?.remove();
    // Drops the reservation when the native call was refused before it began.
    cancel();
  }
}

/**
 * Turns one mounted view, with everything in it, into a PNG `width` pixels wide, whatever the density
 * of the screen. It is see-through where the view is. Rejects only with a `VideoCutError`.
 *
 * - The view may be mounted outside the screen. Give it `collapsable={false}`, or Android may have no
 *   view for it.
 * - Its own opacity is in the picture, its own transform is not: that belongs to the layer.
 * - A picture is as sharp as what the screen holds. expo-image loads one for the size it is laid out
 *   at, so lay it out large or set `allowDownscaling={false}`, and wait for its `onDisplay`.
 * - Shadows need `boxShadow`. Android's `elevation` is drawn by the window and is left out.
 * - A video, a GPU view or a blur inside it is refused with `ERR_SNAPSHOT`, as it would be a hole.
 */
export async function snapshotView(
  view: RefObject<ViewInstance | null>,
  { width }: { width: number },
): Promise<ViewSnapshot> {
  if (!canEdit(nativeModule)) {
    throw new VideoCutError('ERR_UNAVAILABLE', 'Drawing on a video needs a newer build of the app');
  }
  const tag = findNodeHandle(view.current);
  if (tag == null) {
    throw new VideoCutError('ERR_SNAPSHOT', 'The view is not mounted');
  }
  if (!Number.isFinite(width)) {
    throw new VideoCutError('ERR_SNAPSHOT', 'The width is not a number');
  }
  try {
    return await nativeModule.snapshotView(tag, Math.round(width));
  } catch (failure) {
    throw toVideoCutError(failure, 'ERR_SNAPSHOT');
  }
}
