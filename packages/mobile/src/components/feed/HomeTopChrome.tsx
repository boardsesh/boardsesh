import { selectByVariant } from '../../theme/variants';
import { useRouter } from 'expo-router';
import { useCallback } from 'react';
import { useNativeRootBarItems } from '../../hooks/use-native-root-bar-items';
import { useTheme } from '../../providers/theme-provider';
import { NotificationsToolbarAction } from '../chrome/NotificationsToolbarAction';
import { useAccountRailItem, useBarItemsOnRail, useNotificationsBarItem } from '../chrome/use-root-bar-items';
import { HomeBoardPill } from '../home/board-pill/HomeBoardPill';
import { UserAvatarToolbarAction } from '../user-drawer/UserAvatarToolbarAction';
import { HomeNativeBarView } from './HomeNativeBarView';
import { HomeTopChromeView, type HomeTopChromeViewProps } from './HomeTopChromeView';
export { TOP_ISLAND_BAND } from './HomeTopChromeView';
export type HomeTopChromeProps = Omit<
  HomeTopChromeViewProps,
  'avatar' | 'boardPill' | 'notifications' | 'nativeRailHeader'
>;

/** One element for good: it reads the board itself, and a new element would be a new native title view. */
const BOARD_PILL = <HomeBoardPill />;
const GLASS_AVATAR = <UserAvatarToolbarAction variant="glass" />;

export function HomeTopChrome(props: HomeTopChromeProps) {
  const { variant } = useTheme();
  const router = useRouter();
  const nativeBarItems = useNativeRootBarItems();
  const onOpenNotifications = useCallback(() => router.push('/(tabs)/home/notifications'), [router]);
  const appearance = selectByVariant(variant, { material: 'material', liquidGlass: 'glass' } as const);
  return (
    <HomeTopChromeView
      {...props}
      avatar={<UserAvatarToolbarAction variant={appearance} />}
      boardPill={BOARD_PILL}
      notifications={<NotificationsToolbarAction variant={appearance} onPress={onOpenNotifications} />}
      nativeRailHeader={
        nativeBarItems ? (
          <HomeNativeBarHeader
            onOpenNotifications={onOpenNotifications}
            onOpenSearch={props.onOpenSearch}
            searchAccessibilityLabel={props.searchAccessibilityLabel}
            onHeightChange={props.onHeightChange}
          />
        ) : undefined
      }
    />
  );
}
/** `HomeNativeBarView` with the live account and bell. Mounted only where the bar takes native items. */
function HomeNativeBarHeader({
  onOpenNotifications,
  ...bar
}: {
  onOpenNotifications: () => void;
  onOpenSearch: () => void;
  searchAccessibilityLabel: string;
  onHeightChange: (height: number) => void;
}) {
  const onRail = useBarItemsOnRail();
  const accountItem = useAccountRailItem();
  const notificationsItem = useNotificationsBarItem(onOpenNotifications);
  return (
    <HomeNativeBarView
      {...bar}
      onRail={onRail}
      avatar={GLASS_AVATAR}
      accountItem={accountItem}
      boardPill={BOARD_PILL}
      notificationsItem={notificationsItem}
    />
  );
}
