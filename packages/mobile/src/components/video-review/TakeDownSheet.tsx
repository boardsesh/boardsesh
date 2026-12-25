import { useTranslation } from 'react-i18next';
import { REPORT_REASONS } from '../../lib/climb-videos/report-video';
import type { ClimbVideoReportReason } from '../../lib/video-post/climb-video-requests';
import { reasonToTell, type ReviewItem } from '../../lib/video-review/review-queue';
import { RemovalReasonSheet, type RemovalSheetControls } from '../moderation/RemovalReasonSheet';
import { useReviewWords } from './use-review-words';

type TakeDownSheetProps = RemovalSheetControls & {
  item: ReviewItem;
  onTakeDown: (reason: ClimbVideoReportReason) => void;
};

/** What the climber of a video gets to read when it is taken down. */
export function TakeDownSheet({ item, onTakeDown, ...controls }: TakeDownSheetProps) {
  const { t } = useTranslation('video');
  const words = useReviewWords();
  const name = item.video.climber.displayName?.trim();
  return (
    <RemovalReasonSheet
      {...controls}
      title={words.decisions(item).takeDown ?? t('review.takeDown')}
      question={name ? t('review.tell', { name }) : t('review.tellUnknown')}
      reasons={REPORT_REASONS}
      labelOf={words.told}
      suggested={reasonToTell(item)}
      noteFor={() => t('review.tellNote')}
      onRemove={onTakeDown}
      testID="take-down"
    />
  );
}
