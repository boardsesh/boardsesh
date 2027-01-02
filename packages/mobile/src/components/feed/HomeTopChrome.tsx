import { selectByVariant } from '../../theme/variants';
import { useRouter } from 'expo-router';
import { useCallback, useMemo } from 'react';
import { useNativeRootBarItems } from '../../hooks/use-native-root-bar-items';
import { useTheme } from '../../providers/theme-provider';
import { GlassActionToolbar } from '../chrome';
import { NativeRootHeader } from '../chrome/NativeRootHeader';
import { NotificationsToolbarAction } from '../chrome/NotificationsToolbarAction';
import { barItemsFactory, symbolBarItem } from '../chrome/root-bar-items';
import { useAccountRailItem, useBarItemsOnRail, useNotificationsBarItem } from '../chrome/use-root-bar-items';
import { HomeBoardPill } from '../home/board-pill/HomeBoardPill';
import { HOME_BOARD_PILL_HEIGHT } from '../home/board-pill/HomeBoardPillView';
import { iconMap } from '../icon-map';
import { UserAvatarToolbarAction } from '../user-drawer/UserAvatarToolbarAction';
import { HomeTopChromeView, type HomeTopChromeViewProps } from './HomeTopChromeView';
export { TOP_ISLAND_BAND } from './HomeTopChromeView';
export type HomeTopChromeProps = Omit<
  HomeTopChromeViewProps,
  'avatar' | 'boardPill' | 'notifications' | 'nativeRailHeader'
>;

/** One element for good: it reads the board itself, and a new element would be a new native title view. */
const BOARD_PILL = <HomeBoardPill />;
/** The avatar leading, the bell and find climbers trailing: what the pill has to fit between. */
const PILL_SIDES = { leading: { customSlots: 1 }, trailing: { nativeItems: 2 } };
/** On the iPhone Duo's rail those three leave the bar. */
const RAIL_PILL_SIDES = { leading: {}, trailing: {} };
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
/**
 * The iOS 26 bar, with the board pill as its title view. On the iPhone Duo the
 * account, the bell and find climbers move to the side rail, and the pill stays
 * in the bar, as the capsule on Climbs does.
 */
function HomeNativeBarHeader({
  onOpenNotifications,
  onOpenSearch,
  searchAccessibilityLabel,
  onHeightChange,
}: {
  onOpenNotifications: () => void;
  onOpenSearch: () => void;
  searchAccessibilityLabel: string;
  onHeightChange: (height: number) => void;
}) {
  const onRail = useBarItemsOnRail();
  const accountItem = useAccountRailItem();
  const notificationsItem = useNotificationsBarItem(onOpenNotifications);
  const leftItems = useMemo(() => (onRail ? barItemsFactory([accountItem]) : undefined), [onRail, accountItem]);
  const rightItems = useMemo(
    () =>
      barItemsFactory([
        notificationsItem,
        symbolBarItem({
          label: searchAccessibilityLabel,
          symbol: iconMap['person.badge.plus'].ios,
          onPress: onOpenSearch,
          identifier: 'root.findClimbers',
        }),
      ]),
    [notificationsItem, searchAccessibilityLabel, onOpenSearch],
  );
  return (
    <NativeRootHeader
      titleHidden
      onHeightChange={onHeightChange}
      leftItems={leftItems}
      leftActionsStandalone
      leftActions={
        <GlassActionToolbar actionCount={1}>
          <UserAvatarToolbarAction variant="glass" />
        </GlassActionToolbar>
      }
      centerContent={BOARD_PILL}
      centerContentHeight={HOME_BOARD_PILL_HEIGHT}
      centerContentAlign="start"
      centerItemSides={onRail ? RAIL_PILL_SIDES : PILL_SIDES}
      rightItems={rightItems}
    />
  );
}
