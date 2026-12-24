import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import type { CompareMenuAction } from '../video-compare/CompareTopBar';

type VideoActions = {
  isMine: boolean;
  climberName: string;
  /** Each is null where it can't be done. */
  shareToReels: (() => void) | null;
  save: (() => void) | null;
  shareLink: (() => void) | null;
  openProfile: (() => void) | null;
  remove: { label: string; run: () => void };
};

/** The ⋯ on a video, the one place for everything that can be done with it. */
export function useVideoMenu({
  isMine,
  climberName,
  shareToReels,
  save,
  shareLink,
  openProfile,
  remove: { label: removeLabel, run: remove },
}: VideoActions): CompareMenuAction[] {
  const { t } = useTranslation('video');
  return useMemo(() => {
    const row = (label: string, systemIcon: string, onSelect: (() => void) | null): CompareMenuAction[] =>
      onSelect ? [{ label, systemIcon, onSelect }] : [];
    if (isMine) {
      return [
        ...row(t('sent.share'), 'camera', shareToReels),
        ...row(t('player.save'), 'square.and.arrow.down', save),
        ...row(t('player.shareLink'), 'link', shareLink),
        { label: removeLabel, systemIcon: 'trash', destructive: true, dividerBefore: true, onSelect: remove },
      ];
    }
    return [
      ...row(t('player.profile', { name: climberName }), 'person.crop.circle', openProfile),
      ...row(t('player.shareLink'), 'link', shareLink),
      // Report and Block (#9077) go here, after a divider.
    ];
  }, [t, isMine, climberName, shareToReels, save, shareLink, openProfile, removeLabel, remove]);
}
