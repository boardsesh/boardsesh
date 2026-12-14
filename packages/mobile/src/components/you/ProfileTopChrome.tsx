import { useMemo, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useNativeRootBarItems } from '../../hooks/use-native-root-bar-items';
import { useProfileShareOptions } from '../../hooks/use-profile-share-options';
import { useShareLinkAction } from '../../hooks/use-share-link-action';
import { useProfile } from '../../lib/graphql/hooks';
import { usePrivacySettings } from '../../lib/graphql/hooks/use-privacy';
import { createVariantComponent } from '../../theme/variants';
import { GlassActionToolbar } from '../chrome';
import { barItemsFactory, symbolBarItem, type RootBarItem } from '../chrome/root-bar-items';
import { iconMap } from '../icon-map';
import { ShareIconButton } from '../ShareIconButton';
import { useAccountRailItem, useBarItemsOnRail } from '../chrome/use-root-bar-items';
import { UserAvatarToolbarAction } from '../user-drawer/UserAvatarToolbarAction';
import { GlassProfileTrailingActions, MaterialLogbookAction } from './ProfileTrailingActions';
import { ProfileTopChromeView, type ProfileTopChromeViewProps } from './ProfileTopChromeView';

export type { ProfileTabKey } from './ProfileTopChromeView';
export type ProfileTopChromeProps = Omit<
  ProfileTopChromeViewProps,
  'accountAction' | 'displayName' | 'leftItems' | 'rightItems' | 'trailingActions'
> & {
  /**
   * The one-scroll Profile's Logbook button, before Share (#8682). Left out on the old tabbed
   * Profile, whose Logbook is a sub-tab.
   */
  onOpenLogbook?: () => void;
};

function useOwnProfileShare() {
  const { data: profile } = useProfile();
  const { data: privacy } = usePrivacySettings();
  const share = useProfileShareOptions({
    userId: profile?.id,
    displayName: profile?.displayName,
    isPrivate: privacy?.isPrivate,
  });
  return { profile, share };
}

export const ProfileTopChrome = createVariantComponent<ProfileTopChromeProps>('ProfileTopChrome', {
  material: ProfileTopChromeMaterial,
  liquidGlass: ProfileTopChromeGlass,
});
function ProfileTopChromeMaterial({ onOpenLogbook, ...props }: ProfileTopChromeProps) {
  const { t } = useTranslation('you');
  const { profile, share } = useOwnProfileShare();
  const shareButton = share.url ? <ShareIconButton {...share} url={share.url} appearance="nativeHeader" /> : undefined;
  return (
    <ProfileTopChromeView
      {...props}
      displayName={profile?.displayName}
      accountAction={<UserAvatarToolbarAction variant="material" />}
      trailingActions={
        onOpenLogbook ? (
          <>
            <MaterialLogbookAction onPress={onOpenLogbook} accessibilityLabel={t('tabs.logbook')} />
            {shareButton}
          </>
        ) : (
          shareButton
        )
      }
    />
  );
}
function ProfileTopChromeGlass({ onOpenLogbook, ...props }: ProfileTopChromeProps) {
  const { t } = useTranslation('you');
  const logbookLabel = t('tabs.logbook');
  const { share } = useOwnProfileShare();
  const handleShare = useShareLinkAction(share);
  const nativeBarItems = useNativeRootBarItems();
  const onRail = useBarItemsOnRail();
  const accountItem = useAccountRailItem();
  const leftItems = useMemo(
    () => (nativeBarItems && onRail ? barItemsFactory([accountItem]) : undefined),
    [nativeBarItems, onRail, accountItem],
  );
  const rightItems = useMemo(() => {
    if (!nativeBarItems) {
      return undefined;
    }
    const items: RootBarItem[] = [];
    if (onOpenLogbook) {
      items.push(
        symbolBarItem({
          label: logbookLabel,
          symbol: iconMap.logbook.ios,
          onPress: onOpenLogbook,
          identifier: 'root.profileLogbook',
        }),
      );
    }
    if (share.url) {
      items.push(
        symbolBarItem({
          label: share.accessibilityLabel,
          symbol: 'square.and.arrow.up',
          onPress: handleShare,
          identifier: 'root.shareProfile',
        }),
      );
    }
    return items.length > 0 ? barItemsFactory(items) : undefined;
  }, [nativeBarItems, onOpenLogbook, logbookLabel, share.url, share.accessibilityLabel, handleShare]);

  // Without native bar items the actions are a glass island instead.
  let trailingActions: ReactNode;
  if (nativeBarItems) {
    trailingActions = undefined;
  } else if (onOpenLogbook) {
    trailingActions = (
      <GlassProfileTrailingActions
        logbook={{ onPress: onOpenLogbook, accessibilityLabel: logbookLabel }}
        share={share.url ? { onPress: handleShare, accessibilityLabel: share.accessibilityLabel } : undefined}
      />
    );
  } else if (share.url) {
    trailingActions = (
      <GlassActionToolbar actionCount={1}>
        <ShareIconButton {...share} url={share.url} />
      </GlassActionToolbar>
    );
  }
  return (
    <ProfileTopChromeView
      {...props}
      leftItems={leftItems}
      rightItems={rightItems}
      trailingActions={trailingActions}
      accountAction={
        <GlassActionToolbar actionCount={1}>
          <UserAvatarToolbarAction variant="glass" />
        </GlassActionToolbar>
      }
    />
  );
}
