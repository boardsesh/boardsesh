import { useCallback, type ReactElement } from 'react';
import { RefreshControl, StyleSheet, View } from 'react-native';
import { FlashList } from '@shopify/flash-list';
import { useTranslation } from 'react-i18next';
import type { ClimberReviewItem } from '../../lib/user-reports/climber-report-requests';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import { ActivityIndicator } from '../ActivityIndicator';
import { EmptyState } from '../EmptyState';
import type { ReviewState } from '../moderation/use-queue-decisions';
import { readableColumnStyle } from '../ReadableColumn';
import { ClimberReviewCard, type ClimberReviewActions } from './ClimberReviewCard';

export type ClimberReviewRow = { item: ClimberReviewItem; state: ReviewState };

const keyOf = ({ item }: ClimberReviewRow) => item.climber.id;

export type ClimberReportsViewProps = ClimberReviewActions & {
  rows: readonly ClimberReviewRow[];
  /** Whose posting is being changed. */
  busyClimberId: string | null;
  isOffline: boolean;
  isRefreshing: boolean;
  isLoadingMore: boolean;
  /** In place of the cards: loading, or why there are none. Null for an empty queue. */
  placard: ReactElement | null;
  onRefresh: () => void;
  onEndReached: () => void;
};

/** Every climber with a report that waits for an admin. */
export function ClimberReportsView({
  rows,
  busyClimberId,
  isOffline,
  isRefreshing,
  isLoadingMore,
  placard,
  onRefresh,
  onEndReached,
  onOpenProfile,
  onDealtWith,
  onNothingToDo,
  onSetPosting,
}: ClimberReportsViewProps) {
  const { systemColors, brandColors } = useTheme();
  const { t } = useTranslation('video');
  const renderItem = useCallback(
    ({ item: { item, state } }: { item: ClimberReviewRow }) => (
      <View style={readableColumnStyle}>
        <ClimberReviewCard
          item={item}
          state={state}
          isOffline={isOffline}
          isChangingPosting={busyClimberId === item.climber.id}
          isPostingLocked={busyClimberId !== null}
          onOpenProfile={onOpenProfile}
          onDealtWith={onDealtWith}
          onNothingToDo={onNothingToDo}
          onSetPosting={onSetPosting}
        />
      </View>
    ),
    [isOffline, busyClimberId, onOpenProfile, onDealtWith, onNothingToDo, onSetPosting],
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
        ListEmptyComponent={
          placard ?? <EmptyState size="section" icon="check.small" title={t('review.climbers.empty')} />
        }
        ListFooterComponent={isLoadingMore && rows.length > 0 ? <ActivityIndicator /> : null}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  list: { paddingTop: spacing[4], paddingBottom: spacing[8], paddingHorizontal: spacing[4] },
});
