import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import type { CommentReviewItem } from '../../lib/comment-review/comment-review-requests';
import { ReviewQueueList, type ReviewRow } from '../moderation/ReviewQueueList';
import type { QueuePages } from '../moderation/use-queue-pages';
import { CommentReviewCard, type CommentReviewActions } from './CommentReviewCard';

export type CommentReviewRow = ReviewRow<CommentReviewItem>;

const keyOf = ({ item }: CommentReviewRow) => item.commentUuid;

export type CommentReviewViewProps = CommentReviewActions &
  QueuePages & {
    rows: readonly CommentReviewRow[];
    /** The card whose place is being asked for. */
    openingUuid: string | null;
    /** Whose posting is being changed. */
    busyClimberId: string | null;
    isOffline: boolean;
  };

/** Every comment with a report that waits for an admin. */
export function CommentReviewView({
  rows,
  openingUuid,
  busyClimberId,
  isOffline,
  onOpenProfile,
  onOpenPlace,
  onRemove,
  onKeep,
  onSetPosting,
  ...pages
}: CommentReviewViewProps) {
  const { t } = useTranslation('video');
  const renderCard = useCallback(
    ({ item, state }: CommentReviewRow) => (
      <CommentReviewCard
        item={item}
        state={state}
        isOffline={isOffline}
        isOpening={openingUuid === item.commentUuid}
        isChangingPosting={busyClimberId === item.author.id}
        isPostingLocked={busyClimberId !== null}
        onOpenProfile={onOpenProfile}
        onOpenPlace={onOpenPlace}
        onRemove={onRemove}
        onKeep={onKeep}
        onSetPosting={onSetPosting}
      />
    ),
    [isOffline, openingUuid, busyClimberId, onOpenProfile, onOpenPlace, onRemove, onKeep, onSetPosting],
  );
  return (
    <ReviewQueueList {...pages} rows={rows} keyOf={keyOf} renderCard={renderCard} empty={t('review.comments.empty')} />
  );
}
