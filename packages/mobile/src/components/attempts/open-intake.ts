import type { Intake } from '../../lib/attempts/import-job-state';
import { pickVideos } from '../video-compare/pick-videos';
import { discardCachedVideo } from './attempt-import';

/** As many as the review list takes at once. */
const most = 50;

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

export const openIntake = (wanted: () => boolean) => openBatch(wanted);
