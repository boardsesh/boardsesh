import { useCallback, useMemo, type ReactElement, type ReactNode } from 'react';
import { RefreshControl, StyleSheet, View } from 'react-native';
import { FlashList } from '@shopify/flash-list';
import { useTranslation } from 'react-i18next';
import type { ClimbVideoPostingStop } from '../../lib/video-post/climb-video-report-requests';
import type { ReviewItem } from '../../lib/video-review/review-queue';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import { ActivityIndicator } from '../ActivityIndicator';
import { EmptyState } from '../EmptyState';
import { InsetGroupedActionRow } from '../InsetGroupedActionRow';
import type { ReviewState } from '../moderation/use-queue-decisions';
import { PeopleActionRow } from '../privacy/PeopleActionRow';
import { PeopleCardEdge, PeopleCardRow, PeopleCardSeparator } from '../privacy/PeopleCard';
import { readableColumnStyle } from '../ReadableColumn';
import { Text } from '../Text';
import { VideoReviewCard, type ReviewActions } from './VideoReviewCard';

export type ReviewRow = { item: ReviewItem; state: ReviewState };

/** One list for the cards and the climbers under them, so only what is near the screen is mounted. */
type ListItem =
  | { kind: 'review'; row: ReviewRow }
  | { kind: 'placard' | 'loading' | 'stops-title' | 'stops-end' }
  | { kind: 'stop'; climber: ClimbVideoPostingStop['climber']; isFirst: boolean };

const typeOf = ({ kind }: ListItem) => kind;
const keyOf = (listItem: ListItem) => {
  switch (listItem.kind) {
    case 'review':
      return `video:${listItem.row.item.video.id}`;
    case 'stop':
      return `climber:${listItem.climber.id}`;
    default:
      return listItem.kind;
  }
};

const Column = ({ children }: { children: ReactNode }) => (
  <View style={styles.gutter}>
    <View style={readableColumnStyle}>{children}</View>
  </View>
);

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
  const { systemColors, brandColors } = useTheme();
  const { t } = useTranslation('video');
  const hasStops = stops.length > 0 || hasMoreStops;
  const list = useMemo<ListItem[]>(
    () => [
      ...(rows.length === 0 ? [{ kind: 'placard' } as const] : rows.map((row) => ({ kind: 'review', row }) as const)),
      ...(isLoadingMore ? [{ kind: 'loading' } as const] : []),
      ...(hasStops
        ? [
            { kind: 'stops-title' } as const,
            ...stops.map(({ climber }, index) => ({ kind: 'stop', climber, isFirst: index === 0 }) as const),
            { kind: 'stops-end' } as const,
          ]
        : []),
    ],
    [rows, isLoadingMore, stops, hasStops],
  );
  const renderItem = useCallback(
    ({ item: listItem }: { item: ListItem }) => {
      switch (listItem.kind) {
        case 'review':
          return (
            <Column>
              <VideoReviewCard
                item={listItem.row.item}
                state={listItem.row.state}
                isOffline={isOffline}
                onWatch={onWatch}
                onTakeDown={onTakeDown}
                onLeaveUp={onLeaveUp}
                onSetPosting={onSetPosting}
              />
            </Column>
          );
        case 'placard':
          return (
            <Column>{placard ?? <EmptyState size="section" icon="check.small" title={t('review.empty')} />}</Column>
          );
        case 'loading':
          return <ActivityIndicator />;
        case 'stops-title':
          return (
            <>
              <Column>
                <Text variant="headline" accessibilityRole="header" style={styles.stopsTitle}>
                  {t('review.stops')}
                </Text>
              </Column>
              <PeopleCardEdge edge="top" />
            </>
          );
        case 'stop': {
          const { climber, isFirst } = listItem;
          return (
            <>
              {isFirst ? null : <PeopleCardSeparator />}
              <PeopleActionRow
                person={climber}
                action={t('review.allowShort')}
                actionLabel={t('review.allow', { name: climber.displayName?.trim() || t('compare.climber') })}
                disabled={isOffline || busyClimberId !== null}
                isBusy={busyClimberId === climber.id}
                onAction={onAllowPosting}
              />
            </>
          );
        }
        case 'stops-end':
          return (
            <>
              {hasMoreStops ? (
                <PeopleCardRow>
                  <InsetGroupedActionRow
                    label={t('settings.showMore')}
                    disabled={isOffline}
                    loading={isLoadingStops}
                    onPress={onMoreStops}
                  />
                </PeopleCardRow>
              ) : null}
              <PeopleCardEdge edge="bottom" />
            </>
          );
      }
    },
    [
      t,
      placard,
      isOffline,
      busyClimberId,
      hasMoreStops,
      isLoadingStops,
      onWatch,
      onTakeDown,
      onLeaveUp,
      onSetPosting,
      onAllowPosting,
      onMoreStops,
    ],
  );
  return (
    <View style={[styles.page, { backgroundColor: systemColors.groupedBackground }]}>
      <FlashList
        data={list}
        keyExtractor={keyOf}
        getItemType={typeOf}
        renderItem={renderItem}
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={styles.list}
        refreshControl={
          <RefreshControl refreshing={isRefreshing} onRefresh={onRefresh} tintColor={brandColors.primary} />
        }
        onEndReached={onEndReached}
        onEndReachedThreshold={0.5}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  list: { paddingTop: spacing[4], paddingBottom: spacing[8] },
  gutter: { paddingHorizontal: spacing[4] },
  stopsTitle: { paddingBottom: spacing[2] },
});
