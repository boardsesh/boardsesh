import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import type { BetaLinkReviewItem } from '../../lib/link-reports/beta-link-report-requests';
import { linkReviewKey } from '../../lib/link-reports/report-link';
import { ReviewQueueList, type ReviewRow } from '../moderation/ReviewQueueList';
import type { QueuePages } from '../moderation/use-queue-pages';
import { LinkReviewCard, type LinkReviewActions } from './LinkReviewCard';

export type LinkReviewRow = ReviewRow<BetaLinkReviewItem>;

const keyOf = ({ item }: LinkReviewRow) => linkReviewKey(item);

export type LinkReportsViewProps = LinkReviewActions &
  QueuePages & { rows: readonly LinkReviewRow[]; isOffline: boolean };

/** Every link with a report that waits for an admin. */
export function LinkReportsView({ rows, isOffline, onOpen, onTakeOff, onLeaveOn, ...pages }: LinkReportsViewProps) {
  const { t } = useTranslation('video');
  const renderCard = useCallback(
    ({ item, state }: LinkReviewRow) => (
      <LinkReviewCard
        item={item}
        state={state}
        isOffline={isOffline}
        onOpen={onOpen}
        onTakeOff={onTakeOff}
        onLeaveOn={onLeaveOn}
      />
    ),
    [isOffline, onOpen, onTakeOff, onLeaveOn],
  );
  return (
    <ReviewQueueList {...pages} rows={rows} keyOf={keyOf} renderCard={renderCard} empty={t('review.links.empty')} />
  );
}
