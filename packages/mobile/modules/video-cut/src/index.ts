import { requireOptionalNativeModule } from 'expo-modules-core';

/**
 * - `ERR_SOURCE`: not a readable video inside the app's own cache or documents folder.
 * - `ERR_RANGE`: the start is not before the end, or the range is outside the clip or holds no picture.
 * - `ERR_CANCELLED`: the signal was aborted.
 * - `ERR_NO_SPACE`: the phone ran out of space while writing.
 * - `ERR_CUT`: the phone could not decode or encode this clip.
 * - `ERR_UNAVAILABLE`: this build has no cutter. Check `isVideoCutAvailable()` first.
 */
export type VideoCutErrorCode =
  | 'ERR_SOURCE'
  | 'ERR_RANGE'
  | 'ERR_CANCELLED'
  | 'ERR_NO_SPACE'
  | 'ERR_CUT'
  | 'ERR_UNAVAILABLE';

export type VideoCutRequest = {
  /** A `file://` URI in the app's cache or documents folder. */
  sourceUri: string;
  startSeconds: number;
  endSeconds: number;
  muted: boolean;
};

export type VideoCutOptions = {
  /** Called a few times a second with 0 to 1, never going back. */
  onProgress?: (fraction: number) => void;
  signal?: AbortSignal;
};

export type VideoCutResult = {
  /** A new .mp4 in the cache folder. The caller owns it and deletes it. */
  uri: string;
  /** Shorter than the request when part of it had sound but no picture. */
  seconds: number;
  /** Upright size, so a portrait clip is taller than it is wide. */
  width: number;
  height: number;
  bytes: number;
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
  cut(id: string, sourceUri: string, start: number, end: number, muted: boolean): Promise<VideoCutResult>;
  cancelCut(id: string): void;
  addListener(
    event: 'onCutProgress',
    listener: (payload: { id: string; fraction: number }) => void,
  ): {
    remove(): void;
  };
};

const NATIVE_CODES: readonly VideoCutErrorCode[] = [
  'ERR_SOURCE',
  'ERR_RANGE',
  'ERR_CANCELLED',
  'ERR_NO_SPACE',
  'ERR_CUT',
];

// Null in a browser, in Expo Go and in every binary built before this module.
const nativeModule = requireOptionalNativeModule<VideoCutNativeModule>('BoardseshVideoCut');

export function isVideoCutAvailable(): boolean {
  return typeof nativeModule?.cut === 'function' && typeof nativeModule.reserveCut === 'function';
}

function toVideoCutError(failure: unknown): VideoCutError {
  const { code, message } = (failure ?? {}) as { code?: unknown; message?: unknown };
  return new VideoCutError(
    NATIVE_CODES.find((known) => known === code) ?? 'ERR_CUT',
    typeof message === 'string' ? message : 'The video could not be cut',
  );
}

/**
 * Writes a re-encoded copy of `startSeconds` to `endSeconds`. Rejects only with
 * a `VideoCutError`. An abort settles once the native work has stopped and its
 * partial file is gone. An abort that arrives after the file is finished
 * resolves as usual, so the caller always learns about a file it has to delete.
 */
export async function cutVideo(
  { sourceUri, startSeconds, endSeconds, muted }: VideoCutRequest,
  { onProgress, signal }: VideoCutOptions = {},
): Promise<VideoCutResult> {
  if (!nativeModule || !isVideoCutAvailable()) {
    throw new VideoCutError('ERR_UNAVAILABLE', 'Cutting a video needs a newer build of the app');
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
    return await cutter.cut(id, sourceUri, startSeconds, endSeconds, muted);
  } catch (failure) {
    throw toVideoCutError(failure);
  } finally {
    signal?.removeEventListener('abort', cancel);
    progress?.remove();
    // Drops the reservation when the native call was refused before it began.
    cancel();
  }
}
