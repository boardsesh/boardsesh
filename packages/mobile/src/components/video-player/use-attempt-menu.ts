import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { iconMap } from '../icon-map';
import type { CompareMenuAction } from '../video-compare/CompareTopBar';

type AttemptActions = {
  /** Null while there is no video to edit. */
  edit: (() => void) | null;
  isSend: boolean;
  /** Makes it a send, or an attempt again. */
  mark: () => void;
  /** Null in a build that can't. */
  shareToInstagram: (() => void) | null;
  seeAttempts: () => void;
  /** Null for one that is still on its way to their personal storage, or has a copy there. */
  remove: (() => void) | null;
};

/** The ⋯ on a private attempt. */
export function useAttemptMenu({
  edit,
  isSend,
  mark,
  shareToInstagram,
  seeAttempts,
  remove,
}: AttemptActions): CompareMenuAction[] {
  const { t } = useTranslation('video');
  return useMemo(
    () => [
      ...(edit ? [{ label: t('attemptPage.edit'), systemIcon: iconMap.edit.ios, onSelect: edit }] : []),
      isSend
        ? { label: t('yours.markAttempt'), systemIcon: 'xmark.circle', onSelect: mark }
        : { label: t('yours.markSend'), systemIcon: 'checkmark.circle', onSelect: mark },
      ...(shareToInstagram
        ? [{ label: t('yours.shareInstagram'), systemIcon: 'camera', onSelect: shareToInstagram }]
        : []),
      { label: t('attemptPage.all'), systemIcon: iconMap.frames.ios, onSelect: seeAttempts },
      ...(remove
        ? [
            {
              label: t('storage.remove'),
              systemIcon: 'trash',
              destructive: true,
              dividerBefore: true,
              onSelect: remove,
            },
          ]
        : []),
    ],
    [t, edit, isSend, mark, shareToInstagram, seeAttempts, remove],
  );
}
