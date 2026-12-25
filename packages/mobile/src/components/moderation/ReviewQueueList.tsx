import { useCallback, type ReactElement } from 'react';
import { RefreshControl, StyleSheet, View } from 'react-native';
import { FlashList } from '@shopify/flash-list';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import { ActivityIndicator } from '../ActivityIndicator';
import { EmptyState } from '../EmptyState';
import { readableColumnStyle } from '../ReadableColumn';
import type { ReviewState } from './use-queue-decisions';
import type { QueuePages } from './use-queue-pages';

export type ReviewRow<Item> = { item: Item; state: ReviewState };

type ReviewQueueListProps<Item> = QueuePages & {
  rows: readonly ReviewRow<Item>[];
  /** Keep it and `renderCard` stable: every card draws again when one changes. */
  keyOf: (row: ReviewRow<Item>) => string;
  renderCard: (row: ReviewRow<Item>) => ReactElement;
  /** What it says when nothing waits. */
  empty: string;
};

/** The page of a queue: a card for each thing that waits for an admin. */
export function ReviewQueueList<Item>({
  rows,
  keyOf,
  renderCard,
  empty,
  isRefreshing,
  isLoadingMore,
  placard,
  onRefresh,
  onEndReached,
}: ReviewQueueListProps<Item>) {
  const { systemColors, brandColors } = useTheme();
  const renderItem = useCallback(
    ({ item: row }: { item: ReviewRow<Item> }) => <View style={readableColumnStyle}>{renderCard(row)}</View>,
    [renderCard],
  );
  return (
    <View style={[styles.page, { backgroundColor: systemColors.groupedBackground }]}>
      <FlashList
        data={rows}
        keyExtractor={keyOf}
        renderItem={renderItem}
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={styles.list}
        refreshControl={
          <RefreshControl refreshing={isRefreshing} onRefresh={onRefresh} tintColor={brandColors.primary} />
        }
        onEndReached={onEndReached}
        onEndReachedThreshold={0.5}
        ListEmptyComponent={placard ?? <EmptyState size="section" icon="check.small" title={empty} />}
        ListFooterComponent={isLoadingMore && rows.length > 0 ? <ActivityIndicator /> : null}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  list: { paddingTop: spacing[4], paddingBottom: spacing[8], paddingHorizontal: spacing[4] },
});
