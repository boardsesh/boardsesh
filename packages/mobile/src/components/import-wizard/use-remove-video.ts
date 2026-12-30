import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import type { ReviewClip } from '../../lib/attempts/review';
import { formatStorageSize } from '../../lib/format-storage-size';
import { useConfirm } from '../../providers/dialog-provider';

/** What a video leaves behind when it goes: nothing in Photos changes, and only a copy of ours takes space. */
type Removed = Pick<ReviewClip, 'link' | 'bytes'>;

/** Asks before a video leaves Boardsesh, and says what happens to it. There is no way back from this one. */
export function useAskRemove() {
  const { t } = useTranslation('video');
  const { t: common } = useTranslation('common');
  const confirm = useConfirm();
  return useCallback(
    ({ link, bytes }: Removed) => {
      // They can have deleted a linked one in Photos. Then nobody can say that it stays there.
      const linked = link === 'here' ? t('storage.removeOne.stays') : t('storage.removeLinked', { count: 1 });
      return confirm({
        title: t('storage.removeTitle', { count: 1 }),
        message: link ? linked : t('check.removeCopy', { size: formatStorageSize(bytes) }),
        confirmLabel: t('storage.remove'),
        cancelLabel: common('actions.cancel'),
        destructive: true,
      });
    },
    [t, common, confirm],
  );
}
