import { useNativeRootHeader } from '../../hooks/use-native-root-header';
// Top chrome for the Home (feed) tab, routed by UI variant.
//
// The bar has no title: the tab already names the screen. In its place is the
// board you're on (`HomeBoardPill`), between the account avatar and the
// notifications and find-climbers actions.
//
// Liquid Glass: the floating chrome shared with the other tabs — an always-on
// progressive blur plus glass islands the feed scrolls under.
//
// Material: the shared `MaterialTopAppBar`, with the board beside the avatar.

import { useCallback, useState, type ReactNode } from 'react';
import { StyleSheet, View, type LayoutChangeEvent } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useHorizontalSafeArea } from '../../hooks/use-horizontal-safe-area';
import type { ScrollEdgeBackdrop } from '../../hooks/use-scroll-edge-backdrop';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import { createVariantComponent } from '../../theme/variants';
import { Icon } from '../Icon';
import { ProgressiveBlur } from '../ProgressiveBlur';
import {
  GlassActionToolbar,
  GlassToolbarAction,
  NATIVE_ACTION_SIZE,
  TOP_ACTION_SIZE,
  toolbarGlyphSize,
} from '../chrome';
import { MaterialAppBarAction } from '../chrome/MaterialAppBarAction';
import { MaterialTopAppBar } from '../chrome/MaterialTopAppBar';
import { NativeTitleMaxWidthContext } from '../chrome/native-header-action-context';
import { NativeRootHeader } from '../chrome/NativeRootHeader';
import { HOME_BOARD_PILL_HEIGHT } from '../home/board-pill/HomeBoardPillView';
import { iconMap } from '../icon-map';

const ROW_GUTTER = spacing[4];
/** Between the board pill's slot and what is on each side of it. */
const PILL_SLOT_INSET = spacing[2];
// The floating avatar island's vertical band (matches the other tabs' chrome row):
// used to size the top blur and seed the host's list inset before the real height
// is measured.
export const TOP_ISLAND_BAND = spacing[1] + TOP_ACTION_SIZE + spacing[2];

export type HomeTopChromeViewProps = {
  avatar: ReactNode;
  /** The board you're on. A stable element that reads the board itself, so a new board is no new title view. */
  boardPill: ReactNode;
  notifications: ReactNode;
  nativeRailHeader?: ReactNode;
  /** Open the full-screen climber search (the find-climbers action). */
  onOpenSearch: () => void;
  /** VoiceOver label for the find-climbers action. */
  searchAccessibilityLabel: string;
  /** Report the measured chrome height so the feed insets its top padding. */
  onHeightChange: (height: number) => void;
  /** @deprecated Ignored: the Material app bar no longer tints on scroll. */
  scrollEdge?: ScrollEdgeBackdrop;
};

export const HomeTopChromeView = createVariantComponent('HomeTopChrome', {
  liquidGlass: HomeTopChromeGlass,
  material: HomeTopChromeMaterial,
});

function HomeTopChromeGlass({
  avatar,
  boardPill,
  notifications,
  nativeRailHeader,
  onOpenSearch,
  searchAccessibilityLabel,
  onHeightChange,
}: HomeTopChromeViewProps) {
  const { systemColors } = useTheme();
  const insets = useSafeAreaInsets();
  const horizontalSafeArea = useHorizontalSafeArea();
  const nativeHeader = useNativeRootHeader();

  const handleLayout = useCallback(
    (event: LayoutChangeEvent) => onHeightChange(event.nativeEvent.layout.height),
    [onHeightChange],
  );

  if (nativeHeader && nativeRailHeader) {
    return nativeRailHeader;
  }

  if (nativeHeader) {
    return (
      <NativeRootHeader
        titleHidden
        onHeightChange={onHeightChange}
        leftActionsStandalone
        leftActions={<GlassActionToolbar actionCount={1}>{avatar}</GlassActionToolbar>}
        centerContent={boardPill}
        centerContentHeight={HOME_BOARD_PILL_HEIGHT}
        centerContentAlign="start"
        centerActionWidths={{ leading: NATIVE_ACTION_SIZE, trailing: 2 * NATIVE_ACTION_SIZE }}
        rightActions={
          <GlassActionToolbar actionCount={2}>
            {notifications}
            <GlassToolbarAction onPress={onOpenSearch} accessibilityLabel={searchAccessibilityLabel}>
              <Icon
                name="person.badge.plus"
                size={toolbarGlyphSize(22, NATIVE_ACTION_SIZE)}
                color={systemColors.label}
              />
            </GlassToolbarAction>
          </GlassActionToolbar>
        }
      />
    );
  }

  return (
    <>
      {/* Frost content scrolling under the chrome band, matching the other tabs. */}
      <ProgressiveBlur style={[styles.topBlur, { height: insets.top + TOP_ISLAND_BAND }]} />
      {/* Floating header: the user-avatar island (left) and the actions island
          (right) over the blur — matching the other tabs.
          Deliberately box-none (unlike the opaque Material band below): the glass
          islands float over scrollable content, and the gaps between them must keep
          passing touches through. The islands themselves carry backgrounds, so
          RNGH's Android hit-test still targets them. */}
      <View
        pointerEvents="box-none"
        style={[
          styles.headerChrome,
          {
            paddingTop: insets.top + spacing[1],
            paddingLeft: horizontalSafeArea.left,
            paddingRight: horizontalSafeArea.right,
          },
        ]}
        onLayout={handleLayout}
      >
        <View pointerEvents="box-none" style={styles.headerRow}>
          <GlassActionToolbar actionCount={1}>{avatar}</GlassActionToolbar>
          <BoardPillSlot>{boardPill}</BoardPillSlot>
          {/* Trailing island, two slots wide (the island sizes itself from
              actionCount): the notifications bell, then find-climbers.
              Find-climbers uses a person-add glyph (not a magnifier) so it doesn't
              read as a second "search" next to the Climbs tab's bottom-bar one. */}
          <GlassActionToolbar actionCount={2}>
            {notifications}
            <GlassToolbarAction onPress={onOpenSearch} accessibilityLabel={searchAccessibilityLabel}>
              <Icon maxFontSizeMultiplier={1} name="person.badge.plus" size={22} color={systemColors.label} />
            </GlassToolbarAction>
          </GlassActionToolbar>
        </View>
      </View>
    </>
  );
}

function HomeTopChromeMaterial({
  avatar,
  boardPill,
  notifications,
  onOpenSearch,
  searchAccessibilityLabel,
  onHeightChange,
}: HomeTopChromeViewProps) {
  const { systemColors } = useTheme();

  return (
    <MaterialTopAppBar onHeightChange={onHeightChange}>
      {avatar}
      <BoardPillSlot>{boardPill}</BoardPillSlot>
      {notifications}
      <MaterialAppBarAction
        icon={iconMap['person.badge.plus'].android}
        color={systemColors.label as string}
        onPress={onOpenSearch}
        accessibilityLabel={searchAccessibilityLabel}
      />
    </MaterialTopAppBar>
  );
}

/**
 * The room between the avatar and the actions, with the pill at its leading
 * edge. It tells the pill how wide it is, as UIKit's title slot does, so a
 * narrow bar drops the words instead of cutting the angle.
 */
function BoardPillSlot({ children }: { children: ReactNode }) {
  const [width, setWidth] = useState<number>();
  const handleLayout = useCallback((event: LayoutChangeEvent) => {
    const nextWidth = Math.max(0, event.nativeEvent.layout.width - 2 * PILL_SLOT_INSET);
    setWidth((previous) => (previous === nextWidth ? previous : nextWidth));
  }, []);
  return (
    <View pointerEvents="box-none" style={styles.boardPillSlot} onLayout={handleLayout}>
      <NativeTitleMaxWidthContext.Provider value={width}>{children}</NativeTitleMaxWidthContext.Provider>
    </View>
  );
}

const styles = StyleSheet.create({
  // Progressive blur layer (height applied inline): spans from the top of the screen
  // down to just below the islands row, behind the islands.
  topBlur: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
  },
  headerChrome: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    // Pad the band's bottom so the measured height matches `insets.top +
    // TOP_ISLAND_BAND` (the value the host seeds the list inset with).
    paddingBottom: spacing[2],
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginHorizontal: ROW_GUTTER,
    height: TOP_ACTION_SIZE,
  },
  // Takes the slack between the avatar and the trailing actions, and holds the actions to the trailing edge.
  boardPillSlot: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: PILL_SLOT_INSET,
  },
});
