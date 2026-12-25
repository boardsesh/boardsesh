import { useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { BetaLinkReportReason, BetaLinkReviewItem } from '../../lib/link-reports/beta-link-report-requests';
import { comesOffEverywhere, gravestReason, LINK_REPORT_REASONS } from '../../lib/link-reports/report-link';
import { useLinkReasonWords } from '../link-reports/use-link-reason-words';
import type { RadioOption } from '../RadioGroup';
import { ReportProblemSheet } from '../report-problem/ReportProblemSheet';
import { Text } from '../Text';

type TakeOffSheetProps = {
  item: BetaLinkReviewItem;
  isOffline: boolean;
  isWorking: boolean;
  hasFailed: boolean;
  onTakeOff: (reason: BetaLinkReportReason) => void;
  onClose: () => void;
  onPresented?: () => void;
};

/**
 * Why a link comes off, in the words that whoever added it gets to read. The reason also says from which
 * climbs. It starts at the gravest report, which can be wrong about the video.
 */
export function TakeOffSheet({
  item,
  isOffline,
  isWorking,
  hasFailed,
  onTakeOff,
  onClose,
  onPresented,
}: TakeOffSheetProps) {
  const { t } = useTranslation('video');
  const { t: common } = useTranslation('common');
  const words = useLinkReasonWords();
  const [suggested] = useState(() => gravestReason(item.reports));
  const [reason, setReason] = useState(suggested);
  const pick = useCallback((next: BetaLinkReportReason) => setReason(next), []);
  const reasons = LINK_REPORT_REASONS.map((value): RadioOption<BetaLinkReportReason> => ({
    value,
    label: words.told(value),
    disabled: isWorking,
  }));
  const label = t('review.links.takeOff');
  return (
    <ReportProblemSheet
      title={label}
      subject={item.climbName}
      question={t('review.links.why')}
      reasons={reasons}
      reason={reason}
      onReasonChange={pick}
      footer={
        <Text variant="footnote" tone="secondary">
          {comesOffEverywhere(reason) ? t('review.links.everywhere') : t('review.links.thisClimb')}
        </Text>
      }
      sendLabel={label}
      canSend={!isOffline}
      pending={isWorking}
      onSend={() => onTakeOff(reason)}
      offlineMessage={isOffline ? common('mobile.connectivity.needsConnection') : null}
      errorMessage={hasFailed ? t('review.failed') : null}
      dirty={reason !== suggested}
      onClose={onClose}
      onPresented={onPresented}
      testID="take-off"
    />
  );
}
