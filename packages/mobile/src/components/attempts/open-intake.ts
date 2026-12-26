import { Platform } from 'react-native';
import {
  videoIntake,
  type VideoIntake,
  type VideoPick,
  type VideoPickErrorCode,
} from '../../../modules/video-intake/src';
import type { Intake } from '../../lib/attempts/import-job-state';
import { markVideosPicked } from '../../lib/picked-videos';
import { onceSharedVideoOpens } from '../../lib/share-video/shared-video-store';
import { pickVideos } from '../video-compare/pick-videos';
import { discardCachedVideo } from './attempt-import';

/** As many as the review list takes at once. */
const most = 50;
/** An iPhone reports about this much before anything has moved. */
const notMoving = 0.02;
const noPicker: readonly VideoPickErrorCode[] = ['busy', 'unavailable'];

/** The picker of an app without the newer one. It copies the whole batch before it answers. */
async function openBatch(wanted: () => boolean): Promise<Intake | null> {
  const picked = await pickVideos(most, { isWanted: wanted });
  const waiting = new Set(picked.map(({ uri }) => uri));
  const discard = (uri: string) => {
    waiting.delete(uri);
    discardCachedVideo(uri);
  };
  return {
    items: picked.map(({ fileSize }) => ({ bytes: fileSize })),
    parallel: 1,
    isCopied: true,
    load: async (index) => ({ uri: picked[index].uri }),
    onProgress: () => () => {},
    discard,
    release: () => [...waiting].forEach(discard),
  };
}

type Pick = VideoPick & { isRecovered?: boolean };

/** Null when the climber went back, or when another app shared a video and its screen took the picker's place. */
async function pick(native: VideoIntake, owner: string, wanted: () => boolean): Promise<Pick | null> {
  let isOver = false;
  let giveWay = () => {};
  const over = new Promise<null>((resolve) => {
    giveWay = () => resolve(null);
  });
  const stop = onceSharedVideoOpens(() => {
    isOver = true;
    giveWay();
  });
  try {
    // Android can end the app behind its picker. What was chosen then comes first, instead of asking again. It is
    // handed over only once, so it comes in even when this screen is gone by now.
    const earlier = await native.pending(owner).catch(() => null);
    if (earlier) {
      return { ...earlier, isRecovered: true };
    }
    if (isOver || !wanted()) {
      return null;
    }
    const picking = native.pick({ owner, limit: most }).then((picked) => {
      if (isOver && picked) {
        // Too late: nobody is there to take these any more.
        void native.release(picked.job).catch(() => {});
        return null;
      }
      return picked;
    });
    return await Promise.race([picking, over]);
  } finally {
    stop();
  }
}

/** Answers as soon as the picker closes. Every video is then asked for on its own. */
async function openOneByOne(native: VideoIntake, owner: string, wanted: () => boolean): Promise<Intake | null> {
  // First, so the clean-up after launch leaves the new files alone.
  markVideosPicked();
  const picked = await pick(native, owner, wanted);
  if (!picked) {
    return null;
  }
  const { job, items, isRecovered } = picked;
  return {
    isRecovered,
    items: items.map(({ bytes, takenMs, durationMs }) => ({ bytes, takenMs, durationMs })),
    // Android copies through one provider, where a second copy only slows the first one down.
    parallel: Platform.OS === 'ios' ? 2 : 1,
    load: (index) => native.load(job, items[index].index),
    onProgress: (listener) => {
      const places = new Map(items.map(({ index }, place) => [index, place]));
      const listening = native.addProgressListener(({ job: from, index, fraction, bytes }) => {
        const place = places.get(index);
        if (from === job && place !== undefined) {
          listener({ index: place, fraction: fraction !== null && fraction < notMoving ? null : fraction, bytes });
        }
      });
      return () => listening.remove();
    },
    discard: discardCachedVideo,
    release: () => void native.release(job).catch(() => {}),
  };
}

/** The phone could not show its picker. Nothing was copied, so free space has nothing to do with it. */
export const hadNoPicker = (error: unknown) =>
  error instanceof Error && 'code' in error && noPicker.some((code) => code === error.code);

/** `owner` is the archive's key, so a pick that outlived the app never reaches another login. */
export const openIntake = (owner: string, wanted: () => boolean) =>
  videoIntake ? openOneByOne(videoIntake, owner, wanted) : openBatch(wanted);
