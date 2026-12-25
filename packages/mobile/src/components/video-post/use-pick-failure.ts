import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import type { ShapeProblem } from '../../lib/video-post/video-shape';
import { useConfirm } from '../../providers/dialog-provider';

export type PickFailure = ShapeProblem | 'unreadable' | 'too-large' | 'error';

/** Says why a picked video can't be posted. Resolves whether the climber wants to pick another. */
export function usePickFailure(): (failure: PickFailure) => Promise<boolean> {
  const { t } = useTranslation('video');
  const { t: common } = useTranslation('common');
  const confirm = useConfirm();
  // A dialog, because the player covers the app's own messages on iOS.
  return useCallback(
    (failure) =>
      confirm({
        ...{
          sideways: {
            title: t('post.portraitTitle'),
            message: t('post.sidewaysBody'),
            confirmLabel: t('post.pickAnother'),
          },
          'not-portrait': {
            title: t('post.portraitTitle'),
            message: t('post.notPortraitBody'),
            confirmLabel: t('post.pickAnother'),
          },
          unreadable: { title: t('post.unreadable'), confirmLabel: t('post.pickAnother') },
          'too-large': {
            title: t('post.tooLargeTitle'),
            message: t('post.tooLargeBody'),
            confirmLabel: t('post.pickAnother'),
          },
          error: {
            title: t('post.pickFailed'),
            message: t('offer.failedBody'),
            confirmLabel: common('actions.retry'),
          },
        }[failure],
        cancelLabel: common('actions.cancel'),
      }),
    [confirm, t, common],
  );
}
