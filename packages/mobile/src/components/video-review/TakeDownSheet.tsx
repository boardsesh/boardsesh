import { useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { REPORT_REASONS } from '../../lib/climb-videos/report-video';
import type { ClimbVideoReportReason } from '../../lib/video-post/climb-video-requests';
import { reasonToTell, type ReviewItem } from '../../lib/video-review/review-queue';
import type { RadioOption } from '../RadioGroup';
import { ReportProblemSheet } from '../report-problem/ReportProblemSheet';
import { Text } from '../Text';
import { useReviewWords } from './use-review-words';

type TakeDownSheetProps = {
  item: ReviewItem;
  isOffline: boolean;
  isWorking: boolean;
  hasFailed: boolean;
  onTakeDown: (reason: ClimbVideoReportReason) => void;
  onClose: () => void;
  onPresented?: () => void;
};

/** What its climber gets to read. It starts at the gravest report, which can be wrong about the video. */
export function TakeDownSheet({
  item,
  isOffline,
  isWorking,
  hasFailed,
  onTakeDown,
  onClose,
  onPresented,
}: TakeDownSheetProps) {
  const { t } = useTranslation('video');
  const { t: common } = useTranslation('common');
  const words = useReviewWords();
  const [suggested] = useState(() => reasonToTell(item));
  const [reason, setReason] = useState(suggested);
  const pick = useCallback((next: ClimbVideoReportReason) => setReason(next), []);
  const name = item.video.climber.displayName?.trim();
  const reasons = REPORT_REASONS.map((value): RadioOption<ClimbVideoReportReason> => ({
    value,
    label: words.told(value),
    disabled: isWorking,
  }));
  const label = words.decisions(item).takeDown ?? t('review.takeDown');
  return (
    <ReportProblemSheet
      title={label}
      question={name ? t('review.tell', { name }) : t('review.tellUnknown')}
      reasons={reasons}
      reason={reason}
      onReasonChange={pick}
      footer={
        <Text variant="footnote" tone="secondary">
          {t('review.tellNote')}
        </Text>
      }
      sendLabel={label}
      canSend={!isOffline}
      pending={isWorking}
      onSend={() => onTakeDown(reason)}
      offlineMessage={isOffline ? common('mobile.connectivity.needsConnection') : null}
      errorMessage={hasFailed ? t('review.failed') : null}
      dirty={reason !== suggested}
      onClose={onClose}
      onPresented={onPresented}
      testID="take-down"
    />
  );
}
