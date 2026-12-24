import { useCallback, type ReactElement } from 'react';
import { RefreshControl, StyleSheet, View } from 'react-native';
import { FlashList } from '@shopify/flash-list';
import { useTranslation } from 'react-i18next';
import type { ClimbVideoPostingStop } from '../../lib/video-post/climb-video-report-requests';
import type { ReviewItem } from '../../lib/video-review/review-queue';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import { ActivityIndicator } from '../ActivityIndicator';
import { Avatar } from '../Avatar';
import { Button } from '../Button';
import { EmptyState } from '../EmptyState';
import { InsetGroupedActionRow } from '../InsetGroupedActionRow';
import { InsetGroupedList } from '../InsetGroupedList';
import { ListRow } from '../ListRow';
import { readableColumnStyle } from '../ReadableColumn';
import { Text } from '../Text';
import { VideoReviewCard, type ReviewActions, type ReviewState } from './VideoReviewCard';

const AVATAR_SIZE = 36;

export type ReviewRow = { item: ReviewItem; state: ReviewState };
const keyOf = ({ item }: ReviewRow) => item.video.id;

export type VideoReportsViewProps = ReviewActions & {
  rows: readonly ReviewRow[];
  /** Climbers who can't post. */
  stops: readonly ClimbVideoPostingStop[];
  hasMoreStops: boolean;
  isLoadingStops: boolean;
  /** Whose posting is being changed. */
  busyClimberId: string | null;
  isOffline: boolean;
  isRefreshing: boolean;
  isLoadingMore: boolean;
  /** In place of the cards: loading, or why there are none. Null for an empty queue. */
  placard: ReactElement | null;
  onRefresh: () => void;
  onEndReached: () => void;
  onMoreStops: () => void;
  onAllowPosting: (climber: ClimbVideoPostingStop['climber']) => void;
};

/** Every video with a report or an appeal that waits for an admin, and under them who can't post. */
export function VideoReportsView({
  rows,
  stops,
  hasMoreStops,
  isLoadingStops,
  busyClimberId,
  isOffline,
  isRefreshing,
  isLoadingMore,
  placard,
  onRefresh,
  onEndReached,
  onMoreStops,
  onAllowPosting,
  onWatch,
  onTakeDown,
  onLeaveUp,
  onSetPosting,
}: VideoReportsViewProps) {
  const { t } = useTranslation('video');
  const { systemColors, brandColors } = useTheme();
  const renderRow = useCallback(
    ({ item: { item, state } }: { item: ReviewRow }) => (
      <VideoReviewCard
        item={item}
        state={state}
        isOffline={isOffline}
        onWatch={onWatch}
        onTakeDown={onTakeDown}
        onLeaveUp={onLeaveUp}
        onSetPosting={onSetPosting}
      />
    ),
    [isOffline, onWatch, onTakeDown, onLeaveUp, onSetPosting],
  );
  return (
    <View style={[styles.page, { backgroundColor: systemColors.groupedBackground }]}>
      <FlashList
        data={rows}
        keyExtractor={keyOf}
        renderItem={renderRow}
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={styles.list}
        refreshControl={
          <RefreshControl refreshing={isRefreshing} onRefresh={onRefresh} tintColor={brandColors.primary} />
        }
        onEndReached={onEndReached}
        onEndReachedThreshold={0.5}
        ListEmptyComponent={placard ?? <EmptyState size="section" icon="check.small" title={t('review.empty')} />}
        ListFooterComponent={
          <>
            {isLoadingMore ? <ActivityIndicator /> : null}
            {stops.length > 0 || hasMoreStops ? (
              <View style={styles.stops}>
                <Text variant="headline" accessibilityRole="header">
                  {t('review.stops')}
                </Text>
                <InsetGroupedList>
                  {stops.map(({ climber }) => {
                    const name = climber.displayName?.trim() || t('compare.climber');
                    return (
                      <ListRow
                        key={climber.id}
                        title={name}
                        showSeparator={false}
                        leading={<Avatar uri={climber.avatarUrl} name={climber.displayName} size={AVATAR_SIZE} />}
                        trailing={
                          <Button
                            title={t('review.allowShort')}
                            accessibilityLabel={t('review.allow', { name })}
                            variant="text"
                            size="small"
                            disabled={isOffline || busyClimberId !== null}
                            loading={busyClimberId === climber.id}
                            onPress={() => onAllowPosting(climber)}
                          />
                        }
                      />
                    );
                  })}
                  {hasMoreStops ? (
                    <InsetGroupedActionRow
                      label={t('settings.showMore')}
                      disabled={isOffline}
                      loading={isLoadingStops}
                      onPress={onMoreStops}
                    />
                  ) : null}
                </InsetGroupedList>
              </View>
            ) : null}
          </>
        }
      />
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  list: { ...readableColumnStyle, padding: spacing[4], paddingBottom: spacing[8] },
  stops: { gap: spacing[2] },
});
