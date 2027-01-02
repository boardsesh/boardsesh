import { memo, useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { FlatList, Platform, StyleSheet, View, useWindowDimensions, type LayoutChangeEvent } from 'react-native';
import type { UserBoard } from '@boardsesh/shared-schema';
import { useTheme } from '../../providers/theme-provider';
import { borderRadius, spacing } from '../../theme/tokens';
import { AppMenu } from '../AppMenu';
import { BoardThumbnail } from '../boards/BoardThumbnail';
import { Icon } from '../Icon';
import { PressableSurface } from '../PressableSurface';
import { Text } from '../Text';
import type { BoardCardMenu, DiscoveryBoardItem } from './BoardDiscoveryCardView';
import {
  BOARD_MENU_BUTTON_FOOTPRINT,
  BOARD_MENU_BUTTON_SIZE,
  BOARD_MENU_LONG_PRESS_DELAY_MS,
} from './board-menu-metrics';
import type { GymBoardCover } from './gym-board-covers';
import { useBoardCardMenuRows } from './use-board-card-menu-rows';
import { boardItemAccessibilityLabel, useBoardItemCopy } from './use-board-item-copy';
import { useBoardMenuTarget } from './use-board-menu-target';

const GUTTER = spacing[4];
const GAP = spacing[3];
const COVERS_IN_VIEW = 3;
/** With more boards than fit, a part of the next one shows that the row goes on. */
const PEEK = 0.3;
const MAX_COVER_WIDTH = 132;
/** Height over width. */
const COVER_RATIO = 1.1;
/** The ring around the current board: its line, and the room between it and the art. */
const RING_WIDTH = 2.5;
const RING_GAP = 2;
const RING_OUTSET = RING_WIDTH + RING_GAP;
const CHECK_SIZE = 16;
/** Two lines of name and one of detail. */
const DETAIL_HEIGHT = 18;
const WORDS_HEIGHT = 2 * 20 + DETAIL_HEIGHT;
/** What the ⋯ takes from the end of the detail line: its glyph is at the edge on iOS, in the middle elsewhere. */
const MENU_GLYPH_ROOM = Platform.OS === 'ios' ? 26 : BOARD_MENU_BUTTON_FOOTPRINT / 2 + 12;
/** The ⋯ is on the detail line, and its target goes this far under it. Up, it stays on the name, never on the art. */
const menuOverhangFor = (fontScale: number) =>
  Math.max(0, (BOARD_MENU_BUTTON_FOOTPRINT - DETAIL_HEIGHT * fontScale) / 2);

export function coverWidthFor(listWidth: number, coverCount: number): number {
  const hasMore = coverCount > COVERS_IN_VIEW;
  const room = listWidth - GUTTER - (hasMore ? COVERS_IN_VIEW * GAP : GUTTER + (COVERS_IN_VIEW - 1) * GAP);
  return Math.min(MAX_COVER_WIDTH, Math.floor(room / (hasMore ? COVERS_IN_VIEW + PEEK : COVERS_IN_VIEW)));
}

const coverArtHeight = (width: number) => Math.round(width * COVER_RATIO);

/** One board of the row: what the cover says, and the board as the picker's lists read it, for its menu. */
export type GymRowBoard = { cover: GymBoardCover; item: DiscoveryBoardItem };

const keyExtractor = ({ item }: GymRowBoard) => item.key;
const Gap = () => <View style={styles.gap} />;

/** A gym's boards side by side, each shown whole. */
export const GymBoardCovers = memo(function GymBoardCovers({
  boards,
  menu,
  menuKeys,
  isLoading,
  holdsHeight,
  onSelect,
}: {
  boards: GymRowBoard[];
  /** The ⋯, the hold and their rows, for the boards in `menuKeys`, or for all of them without it. */
  menu: BoardCardMenu | undefined;
  menuKeys: ReadonlySet<string> | undefined;
  /** More may join at the end. */
  isLoading: boolean;
  /** As tall, and its covers as wide, as with any boards in it. */
  holdsHeight: boolean;
  onSelect: (board: UserBoard, position: number) => void;
}) {
  const window = useWindowDimensions();
  // A sheet is narrower than the window on iOS 26 and on a tablet, so the row is measured.
  const [listWidth, setListWidth] = useState(window.width);
  const onLayout = useCallback((event: LayoutChangeEvent) => setListWidth(event.nativeEvent.layout.width), []);
  const width = coverWidthFor(listWidth, holdsHeight ? COVERS_IN_VIEW + 1 : boards.length);
  const menuOverhang = menuOverhangFor(window.fontScale);
  const minHeight = holdsHeight
    ? Math.ceil(RING_OUTSET) +
      coverArtHeight(width) +
      spacing[2] +
      Math.ceil(WORDS_HEIGHT * window.fontScale + (menu ? menuOverhang : 0))
    : undefined;
  const renderItem = useCallback(
    ({ item: { cover, item }, index }: { item: GymRowBoard; index: number }) => (
      <Cover
        cover={cover}
        item={item}
        menu={menuKeys === undefined || menuKeys.has(item.key) ? menu : undefined}
        menuOverhang={menuOverhang}
        position={index}
        width={width}
        onSelect={onSelect}
      />
    ),
    [menu, menuKeys, menuOverhang, width, onSelect],
  );
  return (
    <View onLayout={onLayout} style={{ minHeight }}>
      <FlatList
        horizontal
        data={boards}
        renderItem={renderItem}
        keyExtractor={keyExtractor}
        ItemSeparatorComponent={Gap}
        ListFooterComponent={isLoading ? <CoverSkeletons width={width} /> : undefined}
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.content}
        initialNumToRender={4}
        maxToRenderPerBatch={4}
        windowSize={3}
      />
    </View>
  );
});

const Cover = memo(function Cover({
  cover: { board, name, size, angle, isCurrent },
  item,
  menu,
  menuOverhang,
  position,
  width,
  onSelect,
}: GymRowBoard & {
  menu: BoardCardMenu | undefined;
  menuOverhang: number;
  position: number;
  width: number;
  onSelect: (board: UserBoard, position: number) => void;
}) {
  const { t } = useTranslation('boards');
  const { systemColors } = useTheme();
  const copy = useBoardItemCopy(item);
  const menuRows = useBoardCardMenuRows(item, menu);
  const handlePress = useCallback(() => onSelect(board, position), [onSelect, board, position]);
  const { menuRef, onLongPress, accessibilityActions, onAccessibilityAction } = useBoardMenuTarget(
    menuRows,
    handlePress,
  );
  const hasMenu = menuRows.rows.length > 0;
  const artSize = useMemo(() => ({ width, height: coverArtHeight(width) }), [width]);
  // An unfinished Spraywall says where its import is, as on the picker's rows: there is nothing to climb on yet.
  const { importLabel } = copy;
  const detail = importLabel ? null : [size, angle].filter(Boolean).join(' · ');

  const cover = (
    <PressableSurface
      onPress={handlePress}
      onLongPress={onLongPress}
      delayLongPress={BOARD_MENU_LONG_PRESS_DELAY_MS}
      feedback="opacity"
      accessibilityRole="button"
      accessibilityLabel={boardItemAccessibilityLabel({ ...item, subtitle: detail }, copy)}
      accessibilityState={{ selected: isCurrent }}
      accessibilityActions={accessibilityActions}
      onAccessibilityAction={onAccessibilityAction}
      style={{ width, paddingBottom: hasMenu ? menuOverhang : 0 }}
      testID="gym-board-cover"
    >
      <View>
        <BoardThumbnail board={board} size={artSize} shape="cover" />
        {isCurrent ? <View pointerEvents="none" style={[styles.ring, { borderColor: systemColors.accent }]} /> : null}
      </View>
      <Text
        variant="subheadline"
        emphasized
        color={isCurrent ? systemColors.accent : systemColors.label}
        numberOfLines={2}
        style={styles.name}
      >
        {name}
      </Text>
      <View style={[styles.detail, hasMenu ? styles.detailBesideMenu : null]}>
        {importLabel ? (
          <>
            <View style={[styles.importDot, { backgroundColor: systemColors.secondaryLabel }]} />
            <Text
              variant="footnote"
              color={systemColors.secondaryLabel}
              numberOfLines={2}
              accessibilityLiveRegion="polite"
              style={styles.size}
            >
              {importLabel}
            </Text>
          </>
        ) : null}
        {!importLabel && size ? (
          <Text variant="footnote" color={systemColors.secondaryLabel} numberOfLines={1} style={styles.size}>
            {size}
          </Text>
        ) : null}
        {/* Its own text, so it never shortens. A browser drops a plain space at the start of one. */}
        {!importLabel && angle ? (
          <Text variant="footnote" color={systemColors.secondaryLabel} numberOfLines={1} style={styles.angle}>
            {size ? `\u00a0· ${angle}` : angle}
          </Text>
        ) : null}
        {/* Beside the ⋯ there is no room for a size and this too, and the ring says it already. */}
        {isCurrent && !(size && hasMenu) ? (
          <View style={styles.check}>
            <Icon name="check.small" size={CHECK_SIZE} color={systemColors.accent} />
          </View>
        ) : null}
      </View>
    </PressableSurface>
  );
  if (!hasMenu) {
    return cover;
  }
  return (
    <View style={styles.coverWithMenu}>
      <AppMenu
        actions={menuRows.menuActions}
        onSelectIndex={menuRows.selectFromHold}
        trigger="longPress"
        menuKey={item.key}
        menuRef={menuRef}
      >
        {cover}
      </AppMenu>
      {/* Outside the cover's own target, which would take the tap. */}
      <View style={styles.menuButton}>
        <AppMenu
          key={item.key}
          iconName="more"
          iconAppearance="plain"
          anchorSize={BOARD_MENU_BUTTON_SIZE}
          glyphAlignment="trailing"
          accessibilityLabel={t('mobile.discovery.cardActionsAria', { name })}
          actions={menuRows.menuActions}
          onSelectIndex={menuRows.selectFromMenuButton}
        />
      </View>
    </View>
  );
});

function CoverSkeletons({ width }: { width: number }) {
  const { systemColors } = useTheme();
  const tile = { width, height: coverArtHeight(width), backgroundColor: systemColors.fill };
  return (
    <View style={styles.skeletons} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <View style={[styles.skeleton, tile]} />
      <View style={[styles.skeleton, tile]} />
    </View>
  );
}

const styles = StyleSheet.create({
  content: {
    paddingHorizontal: GUTTER,
    // The list clips, and the ring goes round the art.
    paddingTop: Math.ceil(RING_OUTSET),
  },
  gap: {
    width: GAP,
  },
  ring: {
    position: 'absolute',
    top: -RING_OUTSET,
    bottom: -RING_OUTSET,
    start: -RING_OUTSET,
    end: -RING_OUTSET,
    borderWidth: RING_WIDTH,
    borderRadius: borderRadius.lg + RING_OUTSET,
    borderCurve: 'continuous',
  },
  name: {
    marginTop: spacing[2],
  },
  detail: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  detailBesideMenu: {
    paddingEnd: MENU_GLYPH_ROOM,
  },
  coverWithMenu: {
    // As tall as its words, not as the tallest cover: the ⋯ is measured from the bottom.
    alignSelf: 'flex-start',
  },
  menuButton: {
    position: 'absolute',
    bottom: 0,
    end: 0,
    width: BOARD_MENU_BUTTON_FOOTPRINT,
    height: BOARD_MENU_BUTTON_FOOTPRINT,
    alignItems: 'center',
    justifyContent: 'center',
  },
  importDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    marginEnd: spacing[1],
  },
  size: {
    flexShrink: 1,
    minWidth: 0,
  },
  angle: {
    flexShrink: 0,
  },
  check: {
    marginStart: spacing[1],
    flexShrink: 0,
  },
  skeletons: {
    flexDirection: 'row',
  },
  skeleton: {
    marginStart: GAP,
    borderRadius: borderRadius.lg,
    borderCurve: 'continuous',
  },
});
