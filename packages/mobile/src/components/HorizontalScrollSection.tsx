import { type ReactNode } from 'react';
import { View, ScrollView, StyleSheet } from 'react-native';
import { SectionHeader, type SectionDisclosure } from './SectionHeader';
import { ActivityIndicator } from './ActivityIndicator';
import { spacing } from '../theme/tokens';

export type HorizontalScrollSectionProps = {
  title: string;
  /** Horizontally-laid-out card children (playlist cards, beta cards, …). */
  children: ReactNode;
  /** Fires when the user scrolls near the right edge — drives pagination. */
  onEndReached?: () => void;
  /** True while the first page is loading (renders a centered spinner). */
  loading?: boolean;
  /** True while a subsequent page is loading (renders a trailing spinner). */
  isLoadingMore?: boolean;
  /** Trailing header affordance (e.g. "See all") — expands the shelf to a full list. */
  actionLabel?: string;
  onActionPress?: () => void;
  /** Height of the loading row / minimum shelf height, sized to the cards the
   *  shelf holds (120-tall playlist cards vs 192-tall beta cards). */
  minHeight?: number;
  /** Makes the shelf collapsible. A collapsed shelf renders the header alone —
   *  the scroller is unmounted, so `onEndReached` pagination can't fire. */
  disclosure?: SectionDisclosure;
};

// Right-edge slop (px) at which onEndReached fires, so the next page starts
// loading before the user hits the very end of the scroller.
const END_REACHED_THRESHOLD = 200;
const DEFAULT_MIN_HEIGHT = 160;

/**
 * Horizontal card scroller with a section title and an optional "See all"
 * affordance for fixed, small shelves. Growing playlist shelves use PlaylistShelf.
 * Fires `onEndReached` as the content scrolls within
 * `END_REACHED_THRESHOLD` of the right edge. Generic over its children —
 * playlist shelves on Discover and the beta-links shelf on profiles share it.
 */
export function HorizontalScrollSection({
  title,
  children,
  onEndReached,
  loading,
  isLoadingMore,
  actionLabel,
  onActionPress,
  minHeight = DEFAULT_MIN_HEIGHT,
  disclosure,
}: HorizontalScrollSectionProps) {
  const collapsed = disclosure?.expanded === false;

  const renderShelfItems = () => {
    if (collapsed) {
      return null;
    }
    if (loading) {
      return (
        // testID lets the store-screenshot flows wait until every shelf on a screen
        // has settled (visible while the first page loads, gone once it lands).
        <View
          testID="horizontal-scroll-section-loading"
          style={[
            styles.loadingRow,
            {
              height: minHeight,
            },
          ]}
        >
          <ActivityIndicator size="small" />
        </View>
      );
    }
    return (
      <ScrollView
        horizontal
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
      >
        {children}
        {isLoadingMore ? (
          <View style={styles.footerLoading}>
            <ActivityIndicator size="small" />
          </View>
        ) : null}
      </ScrollView>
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
    gap: spacing[4],
    alignItems: 'flex-start',
  },
  loadingRow: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  footerLoading: {
    width: 48,
    alignSelf: 'center',
    alignItems: 'center',
    justifyContent: 'center',
  },
});
