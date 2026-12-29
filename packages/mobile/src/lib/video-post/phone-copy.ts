import { AppState } from 'react-native';
import { videoMadeSmaller } from '@boardsesh/analytics';
import {
  cutVideo,
  isVideoCutAvailable,
  type VideoCutOptions,
  type VideoCutRequest,
  type VideoCutResult,
} from '../../../modules/video-cut/src';
import { track } from '../analytics';
import { isAuthCredentialGenerationCurrent, subscribeAuthCredentialGenerationChanges } from '../auth-store';
import { whileScanRests } from '../attempts/scan-rests';
import { reportHandledError } from '../error-reporting';
import { releaseClip } from '../temporary-share-image';
import { waitsForApp, whileCutting } from './cutting';
import { cutAgainWhenBack, type CutterIO } from './cut-again';
import { keptVideos } from './kept-videos';
import { PostNotQueued } from './post-engine-io';
import {
  makeSmallerCopy,
  needsSmallerCopy,
  type ClipToSend,
  type PickedClip,
  type SmallerCopyIO,
} from './smaller-copy';

export const isCopiedSmaller = (clip: PickedClip) => needsSmallerCopy(clip, isVideoCutAvailable());

const cutter = (cut: CutterIO['cut'] = cutVideo, waiting?: CutterIO['app']['waiting']): CutterIO => ({
  cut: (request, options) => whileScanRests(() => cut(request, options), options?.signal),
  app: {
    // The real screen, even while the system keeps the app running (iOS with the GPU, Android's job): a cut that dies
    // in the background then still starts over once the climber is back. `cut-goes-on.ts` only picks the words.
    isActive: () => AppState.currentState === 'active',
    subscribe: (changed) => {
      const subscription = AppState.addEventListener('change', changed);
      return () => subscription.remove();
    },
    waiting,
  },
});

/** `cutVideo`, also for a climber who answers a message meanwhile. */
export async function cutVideoAgainWhenBack(
  request: VideoCutRequest,
  options: Required<VideoCutOptions>,
): Promise<VideoCutResult> {
  const attempt = await cutAgainWhenBack(request, options, cutter());
  if (attempt.copy) {
    return attempt.copy;
  }
  throw attempt.error;
}

const onThisPhone = (generation: number): SmallerCopyIO => ({
  ...cutter(
    (request, options) =>
      whileCutting((onProgress) =>
        cutVideo(request, {
          ...options,
          onProgress: (fraction) => {
            options.onProgress?.(fraction);
            onProgress(fraction);
          },
        }),
      ),
    // A post's cut only: while it waits, the system's card lets the app go (`background-card.ts`).
    waitsForApp,
  ),
  sizeOf: keptVideos.sizeOf,
  discard: (uri) => releaseClip(uri, generation, false),
  now: Date.now,
  report: (error) => reportHandledError(error, { tags: { source: 'video-post', op: 'smaller-copy' } }),
  count: (copy) => {
    const { name, properties } = videoMadeSmaller(copy);
    track(name, properties);
  },
});

/**
 * `makeSmallerCopy` with this phone's cutter. It is also over when the account that picked the video signs
 * out: the queue would post it as whoever is signed in by the time the copy is ready.
 */
export async function makeSmallerCopyHere(
  clip: PickedClip,
  generation: number,
  { signal, onProgress }: Required<VideoCutOptions>,
): Promise<ClipToSend | null> {
  const stopping = new AbortController();
  const stop = () => stopping.abort();
  signal.addEventListener('abort', stop);
  const forget = subscribeAuthCredentialGenerationChanges(stop);
  if (signal.aborted || !isAuthCredentialGenerationCurrent(generation)) {
    stop();
  }
  try {
    const copy = await makeSmallerCopy(clip, { signal: stopping.signal, onProgress }, onThisPhone(generation));
    if (copy === null && !signal.aborted) {
      throw new PostNotQueued('signed-out');
    }
    return copy;
  } finally {
    forget();
    signal.removeEventListener('abort', stop);
  }
}
