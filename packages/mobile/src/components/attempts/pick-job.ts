import type { VideoIntake, VideoPick, VideoPickErrorCode } from '../../../modules/video-intake/src';
import { videoLibrary } from '../../../modules/video-intake/src/library';
import { onceSharedVideoOpens } from '../../lib/share-video/shared-video-store';

const noPicker: readonly VideoPickErrorCode[] = ['busy', 'unavailable'];

/** The phone could not show its picker. Nothing was copied, so free space has nothing to do with it. */
export const hadNoPicker = (error: unknown) =>
  error instanceof Error && 'code' in error && noPicker.some((code) => code === error.code);

/** Android keeps no more links than this for one app, and with none left its picker doesn't even open. */
export async function hadNoRoom(error: unknown) {
  const room = hadNoPicker(error) ? await videoLibrary?.room().catch(() => null) : null;
  return !!room && room.used >= room.most;
}

type Options = {
  /** The archive's key, so a pick that outlived the app never reaches another login. */
  owner: string;
  limit: number;
  wanted: () => boolean;
  /** Takes what was chosen before Android ended the app behind its picker. That was an import. */
  recovers?: boolean;
};

/** Null when the climber went back, or when another app shared a video and its screen took the picker's place. */
export async function pickJob(
  native: VideoIntake,
  { owner, limit, wanted, recovers = false }: Options,
): Promise<(VideoPick & { isRecovered?: boolean }) | null> {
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
    // What was chosen then comes first, instead of asking again. It is handed over only once, so it comes in even
    // when this screen is gone by now.
    const earlier = recovers ? await native.pending(owner).catch(() => null) : null;
    if (earlier) {
      return { ...earlier, isRecovered: true };
    }
    if (isOver || !wanted()) {
      return null;
    }
    const picking = native.pick({ owner, limit }).then((picked) => {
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
