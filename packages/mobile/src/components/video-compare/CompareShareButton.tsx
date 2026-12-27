import { useCallback, useEffect, useMemo, useState } from 'react';
import { Platform } from 'react-native';
import { useTranslation } from 'react-i18next';
import { usePublicProfile } from '../../lib/graphql/hooks/use-social';
import { isReelVideoAvailable } from '../../lib/instagram-share';
import { isOwnPair, type Comparison } from '../../lib/video-compare/comparison';
import { useChoose } from '../../providers/dialog-provider';
import { AppMenu } from '../AppMenu';
import { ChromeIconButton } from '../ChromeIconButton';
import type { CompareMenuAction } from './CompareTopBar';
import { markHandle } from './mark-handle';
import type { ShareDestination } from './use-share-comparison';

type CompareShareButtonProps = {
  comparison: Pick<Comparison, 'owner' | 'other'>;
  /** With their handle on Instagram, for the mark. */
  onPick: (destination: ShareDestination, handle: string | null) => void;
  canSave: boolean;
};

/** Shares two tries of their own. With somebody else in it, it says why that one stays here. */
export function CompareShareButton({ comparison, onPick, canSave }: CompareShareButtonProps) {
  const { owner, other } = comparison;
  return isOwnPair(comparison) ? (
    <OwnPairShareButton owner={owner} canSave={canSave} onPick={onPick} />
  ) : (
    <StaysHereButton name={other.kind === 'climber' ? other.name : null} />
  );
}

function OwnPairShareButton({
  owner,
  canSave,
  onPick,
}: Omit<CompareShareButtonProps, 'comparison'> & { owner: string }) {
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
  const pick = useCallback((destination: ShareDestination) => onPick(destination, handle), [onPick, handle]);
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

/**
 * An iPhone fits the share symbol into its box, and there it comes out smaller than on the menu beside it, which
 * sizes it as type. Android draws both at the same size.
 */
const SHARE_GLYPH = Platform.OS === 'ios' ? 24 : undefined;

function StaysHereButton({ name }: { name: string | null }) {
  const { t } = useTranslation('video');
  const { t: common } = useTranslation('common');
  const choose = useChoose();
  const explain = () =>
    void choose({
      title: t('compareShare.staysTitle'),
      message: name === null ? t('compareShare.staysBody') : t('compareShare.staysBodyNamed', { name }),
      options: [{ value: 'close', label: common('actions.ok'), cancel: true }],
      cancelValue: 'close',
    });
  return (
    <ChromeIconButton
      icon="share"
      glyphSize={SHARE_GLYPH}
      onPress={explain}
      accessibilityLabel={t('compareShare.button')}
    />
  );
}
