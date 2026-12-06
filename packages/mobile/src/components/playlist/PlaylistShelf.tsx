import { useCallback, useMemo, useRef } from 'react';
import {
  Platform,
  View,
  StyleSheet,
  useWindowDimensions,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';
import { FlashList, type ListRenderItem } from '@shopify/flash-list';
import { SectionHeader } from '../SectionHeader';
import { ActivityIndicator } from '../ActivityIndicator';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import { textStyles as fallbackTextStyles } from '../../theme/typography';
import { textFontScale } from '../../theme/dynamic-type';
import type { TextVariant } from '../../theme/typography';
import {
  PLAYLIST_CARD_ART,
  PLAYLIST_CARD_ART_GAP,
  PLAYLIST_CARD_TEXT_GAP,
  PLAYLIST_CARD_TITLE_LINES,
  playlistCardTitleVariant,
  type PlaylistCardSize,
} from './playlist-card-layout';

export type PlaylistShelfProps<PlaylistItem> = {
  title: string;
  items: readonly PlaylistItem[];
  renderItem: ListRenderItem<PlaylistItem>;
  keyExtractor: (item: PlaylistItem, index: number) => string;
  extraData?: unknown;
  loading?: boolean;
  isLoadingMore?: boolean;
  hasMore: boolean;
  onEndReached: () => void;
  actionLabel?: string;
  onActionPress?: () => void;
  /**
   * The `PlaylistCard` size the shelf draws (#8387). The shelf's height is fixed,
   * so it has to know before the cards draw.
   */
  cardSize: PlaylistCardSize;
};

/** The shelf stops growing here. PlaylistCard's `Text` has no cap, so from AX1 up its lines outgrow it. */
const SHELF_MAX_TEXT_SCALE = 1.5;

/**
 * A shelf of `PlaylistCard`s: the square art, a gap, two lines of title and the
 * caption1 muted line, each line on its own Dynamic Type ramp. Caption1 grows
 * faster than fontScale from xLarge to xxxLarge (1.5x at xxxLarge).
 */
export function playlistShelfHeight(
  cardSize: PlaylistCardSize,
  fontScale: number,
  lineHeightOf: (variant: TextVariant) => number,
): number {
  const titleVariant = playlistCardTitleVariant(cardSize);
  const lineScale = (variant: TextVariant) =>
    Math.min(textFontScale(variant, fontScale, Platform.OS), SHELF_MAX_TEXT_SCALE);
  return (
    PLAYLIST_CARD_ART[cardSize] +
    PLAYLIST_CARD_ART_GAP +
    PLAYLIST_CARD_TEXT_GAP +
    Math.ceil(
      PLAYLIST_CARD_TITLE_LINES * lineHeightOf(titleVariant) * lineScale(titleVariant) +
        lineHeightOf('caption1') * lineScale('caption1'),
    )
  );
}

const KEEP_SCROLL_OFFSET = { disabled: true };

function CardSeparator() {
  return <View style={styles.separator} />;
}

/** A bounded horizontal viewport. Data remains paginated in the shared hooks. */
export function PlaylistShelf<PlaylistItem>({
  title,
  items,
  renderItem,
  keyExtractor,
  extraData,
  loading,
  isLoadingMore,
  hasMore,
  onEndReached,
  actionLabel,
  onActionPress,
  cardSize,
}: PlaylistShelfProps<PlaylistItem>) {
  const { fontScale } = useWindowDimensions();
  const { textStyles } = useTheme();
  const height = playlistShelfHeight(
    cardSize,
    fontScale,
    (variant) => textStyles[variant].lineHeight ?? fallbackTextStyles[variant].lineHeight,
  );
  const footerStyle = useMemo(() => [styles.footer, { height: PLAYLIST_CARD_ART[cardSize] }], [cardSize]);
  const renderFooter = useCallback(
    () => (
      <View style={footerStyle}>
        <ActivityIndicator size="small" />
      </View>
    ),
    [footerStyle],
  );
  const listStyle = useMemo(() => ({ height }), [height]);
  const interaction = useRef({ armed: false, dragging: false, momentum: false });
  const handleBeginDrag = useCallback(() => {
    interaction.current = { armed: !loading && !isLoadingMore, dragging: true, momentum: false };
  }, [loading, isLoadingMore]);
  const handleEndDrag = useCallback(() => {
    interaction.current.dragging = false;
  }, []);
  const handleMomentumBegin = useCallback(() => {
    interaction.current.momentum = true;
  }, []);
  const handleMomentumEnd = useCallback(() => {
    interaction.current.momentum = false;
    interaction.current.armed = false;
  }, []);
  const requestPage = useCallback(() => {
    const current = interaction.current;
    if (!current.armed || (!current.dragging && !current.momentum)) return;
    if (!hasMore || loading || isLoadingMore) {
      current.armed = false;
      return;
    }
    // Consume before invoking: append, dedup, and layout callbacks cannot drain
    // pages during this gesture. A new drag permits retries after a failed page.
    current.armed = false;
    onEndReached();
  }, [hasMore, loading, isLoadingMore, onEndReached]);
  const handleScroll = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent;
      // Also inspect user scrolls so another drag can retry at an unchanged end
      // after a duplicate page or failure (FlashList may not emit onEndReached again).
      if (contentSize.width - contentOffset.x - layoutMeasurement.width < 200) requestPage();
    },
    [requestPage],
  );
  return (
    <View style={styles.section}>
      <SectionHeader title={title} actionLabel={actionLabel} onActionPress={onActionPress} />
      {loading ? (
        <View style={[styles.loading, listStyle]}>
          <ActivityIndicator size="small" />
        </View>
      ) : (
        <View style={listStyle}>
          <FlashList
            // FlashList needs the bounded height on its native viewport as well as the wrapper.
            style={listStyle}
            horizontal
            data={items}
            renderItem={renderItem}
            keyExtractor={keyExtractor}
            extraData={extraData}
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.content}
            ItemSeparatorComponent={CardSeparator}
            ListFooterComponent={isLoadingMore ? renderFooter : null}
            drawDistance={240}
            maintainVisibleContentPosition={KEEP_SCROLL_OFFSET}
            onEndReached={requestPage}
            onEndReachedThreshold={0.5}
            onScroll={handleScroll}
            onScrollBeginDrag={handleBeginDrag}
            onScrollEndDrag={handleEndDrag}
            onMomentumScrollBegin={handleMomentumBegin}
            onMomentumScrollEnd={handleMomentumEnd}
            scrollEventThrottle={16}
          />
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  section: { marginBottom: spacing[2] },
  content: { paddingHorizontal: spacing[4] },
  // 12pt between cards (#8387's size ladder: 16 gutter, 12 gaps).
  separator: { width: spacing[3] },
  loading: { alignItems: 'center', justifyContent: 'center' },
  footer: {
    width: 48,
    marginStart: spacing[3],
    alignItems: 'center',
    justifyContent: 'center',
  },
});
