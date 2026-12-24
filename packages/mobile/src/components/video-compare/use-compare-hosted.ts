import { useCallback, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { comparePickFailed, type ComparePickFailure, type CompareSurface } from '@boardsesh/analytics';
import { track } from '../../lib/analytics';
import { isAuthCredentialGenerationCurrent } from '../../lib/auth-store';
import { reportError } from '../../lib/error-reporting';
import type { ComparedClimb, ComparedWith } from '../../lib/video-compare/comparison';
import { discardVideo } from '../../lib/video-compare/comparison-store';
import { keepPair } from '../../lib/video-compare/keep-pair';
import { usableVideo, type PickedVideo } from '../../lib/video-compare/new-comparison';
import { useConfirm } from '../../providers/dialog-provider';
import { useGetVideo, type GetVideo } from '../climb-videos/use-get-video';
import { pickVideos } from './pick-videos';
import { trackOpened } from './track-opened';

/** A video that was posted here, to put beside a try from the climber's own photos. */
export type HostedToCompare = {
  id: string;
  climb: ComparedClimb;
  seconds: number;
  width: number;
  height: number;
  /** Whose it is. `try` for one of their own. */
  other: ComparedWith;
};

type CompareHosted = Pick<GetVideo, 'isGetting' | 'cancel'> & { start: (hosted: HostedToCompare) => void };

/**
 * Picks a try and downloads the video meanwhile, then opens the two. The download is only to watch: it
 * goes in Compare's own folder, like a reel they saved, and is never shared from there.
 */
export function useCompareHosted(
  owner: string | undefined,
  generation: number,
  surface: CompareSurface,
  onReady: (id: string, lineUp: boolean) => void,
): CompareHosted {
  const { t } = useTranslation('video');
  const { t: common } = useTranslation('common');
  const confirm = useConfirm();
  const { isGetting, cancel, get } = useGetVideo(generation);

  /** Their own try, or null when they went back from the picker. */
  const pickTry = useCallback(async (): Promise<PickedVideo | null> => {
    let failure: ComparePickFailure | null = null;
    do {
      try {
        const [asset] = await pickVideos(1);
        if (!asset) {
          return null;
        }
        const picked = usableVideo(asset);
        if (picked) {
          return picked;
        }
        discardVideo(asset.uri);
        failure = 'unreadable';
      } catch (error) {
        reportError(error);
        failure = 'error';
      }
      const { name, properties } = comparePickFailed(failure);
      track(name, properties);
    } while (
      await confirm({
        ...(failure === 'unreadable'
          ? { title: t('post.unreadable'), confirmLabel: t('post.pickAnother') }
          : { title: t('post.pickFailed'), message: t('offer.failedBody'), confirmLabel: common('actions.retry') }),
        cancelLabel: common('actions.cancel'),
      })
    );
    return null;
  }, [confirm, t, common]);

  const start = useCallback(
    async ({ id, climb, seconds, width, height, other }: HostedToCompare) => {
      if (!owner || isGetting) {
        return;
      }
      let picked: Promise<PickedVideo | null> | null = pickTry();
      const answered = picked.then((mine) => {
        if (!mine) {
          cancel();
        }
      });
      await get(
        id,
        async (file) => {
          picked ??= pickTry();
          const mine = await picked;
          if (!mine) {
            file.release(false);
            return;
          }
          // Saving moves the files one by one, so if it fails both have to come again.
          picked = null;
          try {
            const theirs = { uri: file.uri, seconds, width, height, bytes: file.bytes };
            const stillWanted = () => isAuthCredentialGenerationCurrent(generation);
            const kept = await keepPair({ owner, climb, picked: [mine, theirs], other, stillWanted });
            if (!kept) {
              discardVideo(mine.uri);
              return;
            }
            const { comparison, restored } = kept;
            trackOpened(surface, restored ? 'restored' : 'new', comparison);
            onReady(comparison.id, comparison.moves.length === 0);
          } catch (error) {
            discardVideo(mine.uri);
            throw error;
          } finally {
            file.release(false);
          }
        },
        answered,
      );
      // They stopped the download, or it never came.
      const unused = await picked;
      if (unused) {
        discardVideo(unused.uri);
      }
    },
    [owner, generation, isGetting, pickTry, cancel, get, surface, onReady],
  );
  return useMemo(
    () => ({ isGetting, cancel, start: (hosted: HostedToCompare) => void start(hosted) }),
    [isGetting, cancel, start],
  );
}
