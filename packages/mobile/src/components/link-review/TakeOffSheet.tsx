import { useTranslation } from 'react-i18next';
import type { BetaLinkReportReason, BetaLinkReviewItem } from '../../lib/link-reports/beta-link-report-requests';
import { comesOffEverywhere, gravestReason, LINK_REPORT_REASONS } from '../../lib/link-reports/report-link';
import { useLinkReasonWords } from '../link-reports/use-link-reason-words';
import { RemovalReasonSheet, type RemovalSheetControls } from '../moderation/RemovalReasonSheet';

type TakeOffSheetProps = RemovalSheetControls & {
  item: BetaLinkReviewItem;
  onTakeOff: (reason: BetaLinkReportReason) => void;
};

/** Why a link comes off. The reason also says from which climbs. */
export function TakeOffSheet({ item, onTakeOff, ...controls }: TakeOffSheetProps) {
  const { t } = useTranslation('video');
  const words = useLinkReasonWords();
  return (
    <RemovalReasonSheet
      {...controls}
      title={t('review.links.takeOff')}
      subject={item.climbName}
      question={t('review.links.why')}
      reasons={LINK_REPORT_REASONS}
      labelOf={words.told}
      suggested={gravestReason(item.reports)}
      noteFor={(reason) => (comesOffEverywhere(reason) ? t('review.links.everywhere') : t('review.links.thisClimb'))}
      onRemove={onTakeOff}
      testID="take-off"
    />
  );
}
