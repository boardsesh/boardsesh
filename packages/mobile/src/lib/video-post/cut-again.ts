// iOS stops an export when the app goes to the background. A cut that ended that way starts over once the
// climber is back.

import type {
  VideoCutErrorCode,
  VideoCutOptions,
  VideoCutRequest,
  VideoCutResult,
} from '../../../modules/video-cut/src';

/** The first go, and at most two more. */
const MOST_GOES = 3;

export type CutterIO = {
  cut: (request: VideoCutRequest, options: VideoCutOptions) => Promise<VideoCutResult>;
  app: {
    /** On the screen, with nothing of the phone's own over it. */
    isActive: () => boolean;
    /** Tells when that may have changed. Returns the way to stop. */
    subscribe: (changed: () => void) => () => void;
    /** Hears when a go that died with the app away starts to wait for the climber, and when that wait is over. */
    waiting?: (isWaiting: boolean) => void;
  };
};

type Attempt = { copy: VideoCutResult } | { copy: null; error: unknown; wasAway: boolean };

export const isPhoneFull = (error: unknown) =>
  (error as { code?: VideoCutErrorCode } | null)?.code === ('ERR_NO_SPACE' satisfies VideoCutErrorCode);

/** A pending export or handoff can resume when active. The caller checks for cancellation on wake. */
export function comesBack(app: CutterIO['app'], signal: AbortSignal): Promise<void> {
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
  request: VideoCutRequest,
  options: Required<VideoCutOptions>,
  { cut, app }: CutterIO,
): Promise<Attempt> {
  let wasAway = !app.isActive();
  const stopWatching = app.subscribe(() => {
    wasAway ||= !app.isActive();
  });
  try {
    options.onProgress(0);
    return { copy: await cut(request, options) };
  } catch (error) {
    return { copy: null, error, wasAway: wasAway || !app.isActive() };
  } finally {
    stopWatching();
  }
}

/** How the last go ended. That is not the end of it when `signal` was aborted: a finished copy still has to go. */
export async function cutAgainWhenBack(
  request: VideoCutRequest,
  options: Required<VideoCutOptions>,
  io: CutterIO,
): Promise<Attempt> {
  const { signal } = options;
  let attempt = await cutOnce(request, options, io);
  const wasCutOff = () => !signal.aborted && !attempt.copy && attempt.wasAway && !isPhoneFull(attempt.error);
  for (let goes = 1; goes < MOST_GOES && wasCutOff(); goes += 1) {
    io.app.waiting?.(true);
    try {
      await comesBack(io.app, signal);
    } finally {
      io.app.waiting?.(false);
    }
    if (signal.aborted) {
      break;
    }
    attempt = await cutOnce(request, options, io);
  }
  return attempt;
}
