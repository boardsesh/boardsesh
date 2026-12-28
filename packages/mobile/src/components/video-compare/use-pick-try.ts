import { useCallback, useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { comparePickFailed, type ComparePickFailure } from '@boardsesh/analytics';
import { track } from '../../lib/analytics';
import { reportError } from '../../lib/error-reporting';
import { discardVideo } from '../../lib/video-compare/comparison-store';
import { usableVideo, type PickedVideo } from '../../lib/video-compare/new-comparison';
import { useConfirm } from '../../providers/dialog-provider';
import { pickVideos } from './pick-videos';

/** Asks for one video from the climber's own photos, to put beside one that is there already. */
export function usePickTry() {
  const { t } = useTranslation('video');
  const { t: common } = useTranslation('common');
  const confirm = useConfirm();
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => {
      here.current = false;
    };
  }, []);
  /** What they picked, or null when they went back from the picker. */
  return useCallback(async (): Promise<PickedVideo | null> => {
    let failure: ComparePickFailure | null = null;
    do {
      try {
        // Gone from the start means that they said yes in a dialog, so they do want the picker.
        const wasHere = here.current;
        const [asset] = await pickVideos(1, { isWanted: () => here.current || !wasHere });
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
}
