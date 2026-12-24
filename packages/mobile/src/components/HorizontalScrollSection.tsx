import { View, StyleSheet } from 'react-native';
import { FlashList, type ListRenderItem } from '@shopify/flash-list';
import { SectionHeader, type SectionDisclosure } from './SectionHeader';
import { ActivityIndicator } from './ActivityIndicator';
import { spacing } from '../theme/tokens';

export type HorizontalScrollSectionProps<ShelfItem> = {
  title: string;
  items: readonly ShelfItem[];
  /** Keep it stable: every card on screen draws again when it changes. */
  renderItem: ListRenderItem<ShelfItem>;
  keyExtractor: (item: ShelfItem) => string;
  /** Fires when the user scrolls near the right edge — drives pagination. */
  onEndReached?: () => void;
  /** True while the first page is loading (renders a centered spinner). */
  loading?: boolean;
  /** True while a subsequent page is loading (renders a trailing spinner). */
  isLoadingMore?: boolean;
  /** Trailing header affordance (e.g. "See all") — expands the shelf to a full list. */
  actionLabel?: string;
  onActionPress?: () => void;
  /** The height of its cards. A horizontal list has to know it before they draw. */
  height: number;
  /** Makes the shelf collapsible. A collapsed shelf renders the header alone —
   *  the scroller is unmounted, so `onEndReached` pagination can't fire. */
  disclosure?: SectionDisclosure;
};

// Right-edge slop (px) at which onEndReached fires, so the next page starts
// loading before the user hits the very end of the scroller.
const END_REACHED_THRESHOLD = 200;

const CardGap = () => <View style={styles.gap} />;

/**
 * Horizontal card scroller with a section title and an optional "See all"
 * affordance. Only the cards near the screen are mounted, however far a climber
 * scrolls. Playlist shelves use PlaylistShelf, which measures its cards' text.
 * Fires `onEndReached` as the content scrolls within
 * `END_REACHED_THRESHOLD` of the right edge.
 */
export function HorizontalScrollSection<ShelfItem>({
  title,
  items,
  renderItem,
  keyExtractor,
  onEndReached,
  loading,
  isLoadingMore,
  actionLabel,
  onActionPress,
  height,
  disclosure,
}: HorizontalScrollSectionProps<ShelfItem>) {
  const collapsed = disclosure?.expanded === false;

  const renderShelfItems = () => {
    if (collapsed) {
      return null;
    }
    if (loading) {
      return (
        // testID lets the store-screenshot flows wait until every shelf on a screen
        // has settled (visible while the first page loads, gone once it lands).
        <View testID="horizontal-scroll-section-loading" style={[styles.loadingRow, { height }]}>
          <ActivityIndicator size="small" />
        </View>
      );
    }
    return (
      <View style={{ height }}>
        <FlashList
          horizontal
          data={items}
          renderItem={renderItem}
          keyExtractor={keyExtractor}
          ItemSeparatorComponent={CardGap}
          ListFooterComponent={
            isLoadingMore ? (
              <View style={[styles.footerLoading, { height }]}>
                <ActivityIndicator size="small" />
              </View>
            ) : null
          }
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.scrollContent}
          scrollEventThrottle={16}
          onScroll={
            onEndReached
              ? ({ nativeEvent }) => {
                  const { layoutMeasurement, contentOffset, contentSize } = nativeEvent;
                  const distanceFromEnd = contentSize.width - (contentOffset.x + layoutMeasurement.width);
                  if (distanceFromEnd < END_REACHED_THRESHOLD) {
                    onEndReached();
                  }
                }
              : undefined
          }
        />
      </View>
    );
  };
  return (
    <View style={styles.section}>
      <SectionHeader title={title} actionLabel={actionLabel} onActionPress={onActionPress} disclosure={disclosure} />
      {renderShelfItems()}
    </View>
  );
}

const styles = StyleSheet.create({
  section: {
    marginBottom: spacing[2],
  },
  scrollContent: {
    paddingHorizontal: spacing[4],
  },
  gap: {
    width: spacing[4],
  },
  loadingRow: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  footerLoading: {
    width: 48,
    marginStart: spacing[4],
    alignItems: 'center',
    justifyContent: 'center',
  },
});
