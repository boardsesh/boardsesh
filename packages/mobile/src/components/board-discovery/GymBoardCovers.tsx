import { memo, useCallback, useMemo, useState } from 'react';
import { FlatList, StyleSheet, View, useWindowDimensions, type LayoutChangeEvent } from 'react-native';
import type { UserBoard } from '@boardsesh/shared-schema';
import { useTheme } from '../../providers/theme-provider';
import { borderRadius, spacing } from '../../theme/tokens';
import { BoardThumbnail } from '../boards/BoardThumbnail';
import { Icon } from '../Icon';
import { PressableSurface } from '../PressableSurface';
import { Text } from '../Text';
import type { GymBoardCover } from './gym-board-covers';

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
const WORDS_HEIGHT = 2 * 20 + 18;

export function coverWidthFor(listWidth: number, coverCount: number): number {
  const hasMore = coverCount > COVERS_IN_VIEW;
  const room = listWidth - GUTTER - (hasMore ? COVERS_IN_VIEW * GAP : GUTTER + (COVERS_IN_VIEW - 1) * GAP);
  return Math.min(MAX_COVER_WIDTH, Math.floor(room / (hasMore ? COVERS_IN_VIEW + PEEK : COVERS_IN_VIEW)));
}

const coverArtHeight = (width: number) => Math.round(width * COVER_RATIO);

const keyExtractor = ({ board }: GymBoardCover) => board.uuid;
const Gap = () => <View style={styles.gap} />;

/** A gym's boards side by side, each shown whole. */
export const GymBoardCovers = memo(function GymBoardCovers({
  covers,
  isLoading,
  holdsHeight,
  onSelect,
}: {
  covers: GymBoardCover[];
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
  const width = coverWidthFor(listWidth, holdsHeight ? COVERS_IN_VIEW + 1 : covers.length);
  const minHeight = holdsHeight
    ? Math.ceil(RING_OUTSET) + coverArtHeight(width) + spacing[2] + Math.ceil(WORDS_HEIGHT * window.fontScale)
    : undefined;
  const renderItem = useCallback(
    ({ item, index }: { item: GymBoardCover; index: number }) => (
      <Cover cover={item} position={index} width={width} onSelect={onSelect} />
    ),
    [width, onSelect],
  );
  return (
    <View onLayout={onLayout} style={{ minHeight }}>
      <FlatList
        horizontal
        data={covers}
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
  position,
  width,
  onSelect,
}: {
  cover: GymBoardCover;
  position: number;
  width: number;
  onSelect: (board: UserBoard, position: number) => void;
}) {
  const { systemColors } = useTheme();
  const handlePress = useCallback(() => onSelect(board, position), [onSelect, board, position]);
  const artSize = useMemo(() => ({ width, height: coverArtHeight(width) }), [width]);
  const detail = [size, angle].filter(Boolean).join(' · ');
  return (
    <PressableSurface
      onPress={handlePress}
      feedback="opacity"
      accessibilityRole="button"
      accessibilityLabel={[name, detail].filter(Boolean).join(', ')}
      accessibilityState={{ selected: isCurrent }}
      style={{ width }}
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
      <View style={styles.detail}>
        {size ? (
          <Text variant="footnote" color={systemColors.secondaryLabel} numberOfLines={1} style={styles.size}>
            {size}
          </Text>
        ) : null}
        {/* Its own text, so it never shortens. A browser drops a plain space at the start of one. */}
        {angle ? (
          <Text variant="footnote" color={systemColors.secondaryLabel} numberOfLines={1} style={styles.angle}>
            {size ? `\u00a0· ${angle}` : angle}
          </Text>
        ) : null}
        {isCurrent ? (
          <View style={styles.check}>
            <Icon name="check.small" size={CHECK_SIZE} color={systemColors.accent} />
          </View>
        ) : null}
      </View>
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
  detail: {
    flexDirection: 'row',
    alignItems: 'center',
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
