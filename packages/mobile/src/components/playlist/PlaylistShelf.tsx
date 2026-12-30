import { useCallback, useMemo, useRef, type ReactNode } from 'react';
import {
  Platform,
  View,
  StyleSheet,
  useWindowDimensions,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';
import { FlashList, type ListRenderItem } from '@shopify/flash-list';
import { ShelfSection, type ShelfCaptionAction } from '../ShelfHeader';
import { ActivityIndicator } from '../ActivityIndicator';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import { textStyles as fallbackTextStyles } from '../../theme/typography';
import type { TextVariant } from '../../theme/typography';
import {
  PLAYLIST_CARD_ART,
  playlistCardMetrics,
  playlistShelfHeight,
  playlistShelfLines,
  type PlaylistCardSize,
  type PlaylistCardTextSource,
} from './playlist-card-layout';
import { PlaylistShelfTextContext, type PlaylistShelfText } from './playlist-card-text-context';

export type PlaylistShelfProps<PlaylistItem> = {
  title: string;
  /** One line under the title, in secondary label. */
  caption?: string;
  /** Makes the caption a link (`ShelfHeader`). Keep it stable. */
  captionAction?: ShelfCaptionAction;
  /** Anything else at the header's trailing edge (an Edit action, a ✕), after the action. */
  trailing?: ReactNode;
  testID?: string;
  items: readonly PlaylistItem[];
  renderItem: ListRenderItem<PlaylistItem>;
  keyExtractor: (item: PlaylistItem, index: number) => string;
  /**
   * What each item's card prints under its art, the same words `renderItem`
   * hands the card. The shelf's height is fixed before the cards draw, so it
   * reads them to know how many lines to make room for. Keep it stable.
   */
  cardText: (item: PlaylistItem) => PlaylistCardTextSource;
  extraData?: unknown;
  loading?: boolean;
  isLoadingMore?: boolean;
  hasMore: boolean;
  onEndReached: () => void;
  actionLabel?: string;
  onActionPress?: () => void;
  actionTestID?: string;
  /**
   * The `PlaylistCard` size the shelf draws (#8387). The shelf's height is fixed,
   * so it has to know before the cards draw.
   */
  cardSize: PlaylistCardSize;
};

const KEEP_SCROLL_OFFSET = { disabled: true };

function CardSeparator() {
  return <View style={styles.separator} />;
}

/** A bounded horizontal viewport. Data remains paginated in the shared hooks. */
export function PlaylistShelf<PlaylistItem>({
  title,
  caption,
  captionAction,
  trailing,
  testID,
  items,
  renderItem,
  keyExtractor,
  cardText,
  extraData,
  loading,
  isLoadingMore,
  hasMore,
  onEndReached,
  actionLabel,
  onActionPress,
  actionTestID,
  cardSize,
}: PlaylistShelfProps<PlaylistItem>) {
  const { fontScale } = useWindowDimensions();
  const { textStyles } = useTheme();
  const metrics = useMemo(
    () =>
      playlistCardMetrics(cardSize, fontScale, Platform.OS, (variant: TextVariant) => ({
        fontSize: textStyles[variant].fontSize ?? fallbackTextStyles[variant].fontSize,
        lineHeight: textStyles[variant].lineHeight ?? fallbackTextStyles[variant].lineHeight,
      })),
    [cardSize, fontScale, textStyles],
  );
  // Room for the longest title and the widest grade on the shelf: a second
  // title line only when a title needs it, a second muted line only when a
  // grade has to wrap (#8406).
  const lines = useMemo(
    () => playlistShelfLines(cardSize, items.map(cardText), metrics),
    [cardSize, items, cardText, metrics],
  );
  const height = playlistShelfHeight(cardSize, lines, metrics);
  const shelfText = useMemo<PlaylistShelfText>(
    () => ({ titleLines: lines.titleLines, metrics }),
    [lines.titleLines, metrics],
  );
  const action = useMemo(
    () =>
      actionLabel && onActionPress ? { label: actionLabel, onPress: onActionPress, testID: actionTestID } : undefined,
    [actionLabel, onActionPress, actionTestID],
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
    if (!current.armed || (!current.dragging && !current.momentum)) {
      return;
    }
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
      if (contentSize.width - contentOffset.x - layoutMeasurement.width < 200) {
        requestPage();
      }
    },
    [requestPage],
  );
  return (
    <ShelfSection
      title={title}
      caption={caption}
      captionAction={captionAction}
      action={action}
      trailing={trailing}
      testID={testID}
    >
      {loading ? (
        <View style={[styles.loading, listStyle]}>
          <ActivityIndicator size="small" />
        </View>
      ) : (
        <PlaylistShelfTextContext.Provider value={shelfText}>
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
        </PlaylistShelfTextContext.Provider>
      )}
    </ShelfSection>
  );
}

const styles = StyleSheet.create({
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
