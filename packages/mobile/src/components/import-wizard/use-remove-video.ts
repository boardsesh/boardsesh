import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { planReviewRemoval } from '../../lib/attempts/cleanup';
import type { ReviewClip } from '../../lib/attempts/review';
import type { Archive } from '../../lib/attempts/use-archive';
import { useConfirm } from '../../providers/dialog-provider';
import { removalWords } from '../attempts/removal-words';

/**
 * Asks before a video leaves Boardsesh, in the words of Your videos: whether it stays in their photos, or this may be
 * the last one there is. There is no way back.
 */
export function useAskRemove(archive: Archive) {
  const { t } = useTranslation('video');
  const { t: common } = useTranslation('common');
  const confirm = useConfirm();
  return useCallback(
    async (clip: Pick<ReviewClip, 'id' | 'link' | 'bytes'>) =>
      confirm({
        ...removalWords([await planReviewRemoval(archive, clip)], [clip], t),
        confirmLabel: t('storage.remove'),
        cancelLabel: common('actions.cancel'),
        destructive: true,
      }),
    [archive, t, common, confirm],
  );
}
