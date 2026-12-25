import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import type { ClimberReviewItem } from '../../lib/user-reports/climber-report-requests';
import { ReviewQueueList, type ReviewRow } from '../moderation/ReviewQueueList';
import type { QueuePages } from '../moderation/use-queue-pages';
import { ClimberReviewCard, type ClimberReviewActions } from './ClimberReviewCard';

export type ClimberReviewRow = ReviewRow<ClimberReviewItem>;

const keyOf = ({ item }: ClimberReviewRow) => item.climber.id;

export type ClimberReportsViewProps = ClimberReviewActions &
  QueuePages & {
    rows: readonly ClimberReviewRow[];
    /** Whose posting is being changed. */
    busyClimberId: string | null;
    isOffline: boolean;
  };

/** Every climber with a report that waits for an admin. */
export function ClimberReportsView({
  rows,
  busyClimberId,
  isOffline,
  onOpenProfile,
  onDealtWith,
  onNothingToDo,
  onSetPosting,
  ...pages
}: ClimberReportsViewProps) {
  const { t } = useTranslation('video');
  const renderCard = useCallback(
    ({ item, state }: ClimberReviewRow) => (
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
    ),
    [isOffline, busyClimberId, onOpenProfile, onDealtWith, onNothingToDo, onSetPosting],
  );
  return (
    <ReviewQueueList {...pages} rows={rows} keyOf={keyOf} renderCard={renderCard} empty={t('review.climbers.empty')} />
  );
}
