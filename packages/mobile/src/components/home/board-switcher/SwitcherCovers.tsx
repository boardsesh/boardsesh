import { memo, useCallback, useMemo, useState } from 'react';
import { FlatList, StyleSheet, View, useWindowDimensions, type LayoutChangeEvent } from 'react-native';
import type { UserBoard } from '@boardsesh/shared-schema';
import { useTheme } from '../../../providers/theme-provider';
import { borderRadius, spacing } from '../../../theme/tokens';
import { BoardThumbnail } from '../../boards/BoardThumbnail';
import { PressableSurface } from '../../PressableSurface';
import { Text } from '../../Text';
import type { SwitcherBoard } from './home-switcher-boards';
import { switcherBoardLabel } from './switcher-board-label';
import { SwitcherBoardDetail } from './SwitcherBoardDetail';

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

export function coverWidthFor(listWidth: number, coverCount: number): number {
  const hasMore = coverCount > COVERS_IN_VIEW;
  const room = listWidth - GUTTER - (hasMore ? COVERS_IN_VIEW * GAP : GUTTER + (COVERS_IN_VIEW - 1) * GAP);
  return Math.min(MAX_COVER_WIDTH, Math.floor(room / (hasMore ? COVERS_IN_VIEW + PEEK : COVERS_IN_VIEW)));
}

const coverArtHeight = (width: number) => Math.round(width * COVER_RATIO);
/** The name and the angle under the art, on a line each. */
const COVER_WORDS_HEIGHT = spacing[2] + 20 + 18;
/** The row of covers in a list this wide. */
export const coversHeightFor = (listWidth: number) =>
  Math.ceil(RING_OUTSET) + coverArtHeight(coverWidthFor(listWidth, COVERS_IN_VIEW)) + COVER_WORDS_HEIGHT;

const keyExtractor = ({ board }: SwitcherBoard) => board.uuid;
const Gap = () => <View style={styles.gap} />;

/** This gym's boards, side by side. */
export const SwitcherCovers = memo(function SwitcherCovers({
  boards,
  isLoading,
  onSelect,
}: {
  boards: SwitcherBoard[];
  isLoading: boolean;
  onSelect: (board: UserBoard) => void;
}) {
  const window = useWindowDimensions();
  // A sheet is narrower than the window on iOS 26 and on a tablet, so the row is measured.
  const [listWidth, setListWidth] = useState(window.width);
  const onLayout = useCallback((event: LayoutChangeEvent) => setListWidth(event.nativeEvent.layout.width), []);
  const width = coverWidthFor(listWidth, boards.length);
  const renderItem = useCallback(
    ({ item }: { item: SwitcherBoard }) => <BoardCover board={item} width={width} onSelect={onSelect} />,
    [width, onSelect],
  );
  return (
    <View onLayout={onLayout}>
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

const BoardCover = memo(function BoardCover({
  board,
  width,
  onSelect,
}: {
  board: SwitcherBoard;
  width: number;
  onSelect: (board: UserBoard) => void;
}) {
  const { systemColors } = useTheme();
  const handlePress = useCallback(() => onSelect(board.board), [onSelect, board.board]);
  const artSize = useMemo(() => ({ width, height: coverArtHeight(width) }), [width]);
  return (
    <PressableSurface
      onPress={handlePress}
      feedback="opacity"
      accessibilityRole="button"
      accessibilityLabel={switcherBoardLabel(board)}
      accessibilityState={{ selected: board.isCurrent }}
      style={{ width }}
      testID="home-board-switcher-cover"
    >
      <View>
        <BoardThumbnail board={board.board} size={artSize} shape="cover" />
        {board.isCurrent ? (
          <View pointerEvents="none" style={[styles.ring, { borderColor: systemColors.accent }]} />
        ) : null}
      </View>
      <Text
        variant="subheadline"
        emphasized
        color={board.isCurrent ? systemColors.accent : systemColors.label}
        numberOfLines={2}
        style={styles.name}
      >
        {board.name}
      </Text>
      <SwitcherBoardDetail board={board} variant="footnote" hasCheck />
    </PressableSurface>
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
  skeletons: {
    flexDirection: 'row',
  },
  skeleton: {
    marginStart: GAP,
    borderRadius: borderRadius.lg,
    borderCurve: 'continuous',
  },
});
