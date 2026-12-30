import { Platform } from 'react-native';
import type { VideoIntake } from '../../../modules/video-intake/src';
import { markVideosPicked } from '../picked-videos';
import { discardCachedVideo } from './discard-cached-video';
import type { Intake } from './import-job-state';
import type { ReopenAssets } from './import-pipeline/state';

/** An iPhone reports about this much before anything has moved. */
const notMoving = 0.02;

/** Copies out of an open job of the phone, one file at a time. `indexes` are their places in that job. */
export function copiesOf(
  native: VideoIntake,
  job: string,
  indexes: readonly number[],
): Omit<Intake, 'items' | 'linked' | 'copyReason' | 'isRecovered'> {
  return {
    job,
    // Android copies through one provider, where a second copy only slows the first one down.
    parallel: Platform.OS === 'ios' ? 2 : 1,
    load: (place) => native.load(job, indexes[place]),
    // Android providers can stay silent while a cloud video loads. Cancel just that pick on timeout.
    ...(Platform.OS === 'android'
      ? { cancel: (place: number) => void native.cancel(job, indexes[place]).catch(() => {}) }
      : {}),
    onProgress: (listener) => {
      const places = new Map(indexes.map((index, place) => [index, place]));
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

/** Deletes what the copies of an app that was ended left behind, by the names of their jobs. It never rejects. */
export const releaseJobsWith = (native: VideoIntake | null) => async (jobs: readonly string[]) => {
  if (native) {
    await Promise.all(jobs.map((job) => native.release(job).catch(() => {})));
  }
};

/** Null where the phone can't open videos by their ids: Android, a browser and binaries from before it could. */
export function reopenAssetsWith(native: VideoIntake | null): ReopenAssets | null {
  const reopen = native?.reopen;
  if (!native || !reopen) {
    return null;
  }
  return async (_archive, assetIds) => {
    // First, so the clean-up after launch leaves the new files alone.
    markVideosPicked();
    const { job, items } = await reopen(assetIds);
    const copies = copiesOf(
      native,
      job,
      items.map(({ index }) => index),
    );
    if (items.every((item) => 'reason' in item)) {
      copies.release();
      return null;
    }
    return {
      ...copies,
      // Only picking one again helps, whatever the reason is.
      items: items.map((item) => ({
        assetId: assetIds[item.index],
        ...('reason' in item ? { problem: 'lost' as const } : {}),
      })),
    };
  };
}
