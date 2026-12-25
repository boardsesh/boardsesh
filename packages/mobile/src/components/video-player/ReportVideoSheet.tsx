import { useTranslation } from 'react-i18next';
import { REPORT_REASONS } from '../../lib/climb-videos/report-video';
import type { ClimbVideoReportReason } from '../../lib/video-post/climb-video-requests';
import { ReportSheet, type ReportSheetControls } from '../report-problem/ReportSheet';

type ReportVideoSheetProps = ReportSheetControls<ClimbVideoReportReason> & { climbName: string };

/** "What's wrong?" about one video, with the block for its climber beside it. */
export default function ReportVideoSheet({ climbName, ...controls }: ReportVideoSheetProps) {
  const { t } = useTranslation('video');
  const { climberName } = controls;
  const labels: Record<ClimbVideoReportReason, string> = {
    DID_NOT_AGREE: t('report.reason.didNotAgree'),
    ABUSE: t('report.reason.abuse'),
    CHILD_OR_PRIVATE: t('report.reason.childOrPrivate'),
    NOT_THEIRS: t('report.reason.notTheirs'),
    NOT_THE_CLIMB: t('report.reason.notTheClimb'),
    OTHER: t('report.reason.other'),
  };
  return (
    <ReportSheet
      {...controls}
      title={t('report.title')}
      subject={climberName ? t('report.subject', { name: climberName, climb: climbName }) : climbName}
      reasons={REPORT_REASONS.map((value) => ({ value, label: labels[value] }))}
      sent={t('report.sent')}
      wasGone={t('report.wasGone')}
      testID="report-video"
    />
  );
}
