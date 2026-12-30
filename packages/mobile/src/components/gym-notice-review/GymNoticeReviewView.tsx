import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import type { GymNoticeReviewItem } from '../../lib/gym-notices/use-gym-notice-review';
import { ReviewQueueList, type ReviewRow } from '../moderation/ReviewQueueList';
import type { QueuePages } from '../moderation/use-queue-pages';
import { GymNoticeReviewCard, type GymNoticeReviewActions } from './GymNoticeReviewCard';

export type GymNoticeReviewRow = ReviewRow<GymNoticeReviewItem>;

const keyOf = ({ item }: GymNoticeReviewRow) => item.noticeUuid;

export type GymNoticeReviewViewProps = GymNoticeReviewActions &
  QueuePages & { rows: readonly GymNoticeReviewRow[]; isOffline: boolean };

/** Every gym notice with a report that waits for an admin. */
export function GymNoticeReviewView({
  rows,
  isOffline,
  onOpenGym,
  onOpenAuthor,
  onRemove,
  onKeep,
  ...pages
}: GymNoticeReviewViewProps) {
  const { t } = useTranslation('video');
  const renderCard = useCallback(
    ({ item, state }: GymNoticeReviewRow) => (
      <GymNoticeReviewCard
        item={item}
        state={state}
        isOffline={isOffline}
        onOpenGym={onOpenGym}
        onOpenAuthor={onOpenAuthor}
        onRemove={onRemove}
        onKeep={onKeep}
      />
    ),
    [isOffline, onOpenGym, onOpenAuthor, onRemove, onKeep],
  );
  return (
    <ReviewQueueList {...pages} rows={rows} keyOf={keyOf} renderCard={renderCard} empty={t('review.notices.empty')} />
  );
}
