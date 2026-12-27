import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { iconMap } from '../icon-map';
import type { CompareMenuAction } from '../video-compare/CompareTopBar';

type AttemptActions = {
  /** Null while there is no video to edit. */
  edit: (() => void) | null;
  seeAttempts: () => void;
  /** Null for one that is still on its way to their personal storage, or has a copy there. */
  remove: (() => void) | null;
};

/** The ⋯ on a private attempt. */
export function useAttemptMenu({ edit, seeAttempts, remove }: AttemptActions): CompareMenuAction[] {
  const { t } = useTranslation('video');
  return useMemo(
    () => [
      ...(edit ? [{ label: t('attemptPage.edit'), systemIcon: iconMap.edit.ios, onSelect: edit }] : []),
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
    [t, edit, seeAttempts, remove],
  );
}
