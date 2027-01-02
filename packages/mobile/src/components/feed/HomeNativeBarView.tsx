import { useMemo, type ReactNode } from 'react';
import { GlassActionToolbar } from '../chrome';
import { NativeRootHeader } from '../chrome/NativeRootHeader';
import { barItemsFactory, symbolBarItem, type RootBarItem } from '../chrome/root-bar-items';
import { HOME_BOARD_PILL_HEIGHT } from '../home/board-pill/HomeBoardPillView';
import { iconMap } from '../icon-map';

/** The avatar leading, the bell and find climbers trailing: what the pill has to fit between. */
const PILL_SIDES = { leading: { customSlots: 1 }, trailing: { nativeItems: 2 } };
/** On the iPhone Duo's rail those three leave the bar. */
const RAIL_PILL_SIDES = { leading: {}, trailing: {} };

export type HomeNativeBarViewProps = {
  /** UIKit has the bar items on the iPhone Duo's side rail. */
  onRail: boolean;
  avatar: ReactNode;
  /** The avatar's place on the rail, which holds no views. */
  accountItem: RootBarItem;
  /** One element for good: a new one is a new native title view. */
  boardPill: ReactNode;
  notificationsItem: RootBarItem;
  onOpenSearch: () => void;
  searchAccessibilityLabel: string;
  onHeightChange: (height: number) => void;
};

/**
 * Home's iOS 26 bar, with the board pill as its title view. On the iPhone Duo the
 * account, the bell and find climbers move to the side rail, and the pill stays
 * in the bar, as the capsule on Climbs does.
 */
export function HomeNativeBarView({
  onRail,
  avatar,
  accountItem,
  boardPill,
  notificationsItem,
  onOpenSearch,
  searchAccessibilityLabel,
  onHeightChange,
}: HomeNativeBarViewProps) {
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
      leftActions={<GlassActionToolbar actionCount={1}>{avatar}</GlassActionToolbar>}
      centerContent={boardPill}
      centerContentHeight={HOME_BOARD_PILL_HEIGHT}
      centerContentAlign="start"
      centerItemSides={onRail ? RAIL_PILL_SIDES : PILL_SIDES}
      rightItems={rightItems}
    />
  );
}
