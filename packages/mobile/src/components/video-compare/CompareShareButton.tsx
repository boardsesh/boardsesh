import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { usePublicProfile } from '../../lib/graphql/hooks/use-social';
import { readHeaderProfile } from '../../lib/header-profile-store';
import { isReelVideoAvailable } from '../../lib/instagram-share';
import { AppMenu } from '../AppMenu';
import type { CompareMenuAction } from './CompareTopBar';
import { markHandle } from './mark-handle';
import type { ShareDestination, SharedBy } from './use-share-comparison';

type CompareShareButtonProps = {
  /** The account that the comparison is of. */
  owner: string;
  onPick: (destination: ShareDestination, by: SharedBy) => void;
  canSave: boolean;
};

/** Shares the comparison as a video, whoever is in it. */
export function CompareShareButton({ owner, onPick, canSave }: CompareShareButtonProps) {
  const { data: profile } = usePublicProfile(owner);
  const [hasReels, setHasReels] = useState(false);
  useEffect(() => {
    let here = true;
    void isReelVideoAvailable().then((found) => here && setHasReels(found));
    return () => {
      here = false;
    };
  }, []);
  // Until their profile is there the mark goes without. The handle is part of the look that a finished video is kept
  // under, so the next share makes one with it, in place of that one.
  const handle = markHandle(profile?.instagramUrl);
  const loadedName = profile?.displayName ?? null;
  const pick = useCallback(
    (destination: ShareDestination) => {
      // Without signal the profile never comes, but the phone keeps their name for the header.
      const name = loadedName ?? readHeaderProfile()?.displayName ?? null;
      onPick(destination, { handle, name });
    },
    [onPick, handle, loadedName],
  );
  return <ShareMenu canSave={canSave} hasReels={hasReels} onPick={pick} />;
}

type ShareMenuProps = { canSave: boolean; hasReels: boolean; onPick: (destination: ShareDestination) => void };

export function ShareMenu({ canSave, hasReels, onPick }: ShareMenuProps) {
  const { t } = useTranslation('video');
  const actions = useMemo<CompareMenuAction[]>(() => {
    const row = (destination: ShareDestination, label: string, systemIcon: string) => ({
      label,
      systemIcon,
      onSelect: () => onPick(destination),
    });
    return [
      ...(canSave ? [row('photos', t('compareShare.photos'), 'square.and.arrow.down')] : []),
      ...(hasReels ? [row('reel', t('compareShare.reel'), 'film')] : []),
      row('more', t('compareShare.more'), 'ellipsis.circle'),
    ];
  }, [canSave, hasReels, onPick, t]);
  return (
    <AppMenu
      iconName="share"
      accessibilityLabel={t('compareShare.button')}
      actions={actions}
      onSelectIndex={(index) => actions[index]?.onSelect()}
    />
  );
}
