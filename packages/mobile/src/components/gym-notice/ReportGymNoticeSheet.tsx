import { useTranslation } from 'react-i18next';
import type { GymNoticeReportReason } from '../../lib/gym-notices/gym-notice-requests';
import { ReportSheet, type ReportSheetControls } from '../report-problem/ReportSheet';

/** In the order of the server, and in the words a comment is reported with. */
const REASONS = [
  'ABUSE',
  'SEXUAL',
  'CHILD_OR_PRIVATE',
  'SPAM',
  'OTHER',
] as const satisfies readonly GymNoticeReportReason[];

type ReportGymNoticeSheetProps = Omit<ReportSheetControls<GymNoticeReportReason>, 'climberName'> & {
  gymName: string;
};

/** "What's wrong?" about a gym's notice. It never says who wrote it, so there is nobody to block. */
export default function ReportGymNoticeSheet({ gymName, ...controls }: ReportGymNoticeSheetProps) {
  const { t } = useTranslation('boards');
  const { t: common } = useTranslation('common');
  const labels: Record<GymNoticeReportReason, string> = {
    ABUSE: common('comment.report.reason.abuse'),
    SEXUAL: common('comment.report.reason.sexual'),
    CHILD_OR_PRIVATE: common('comment.report.reason.childOrPrivate'),
    SPAM: common('comment.report.reason.spam'),
    OTHER: common('comment.report.reason.other'),
  };
  return (
    <ReportSheet
      {...controls}
      climberName={null}
      isBlocked
      title={t('mobile.gymNotice.report.title')}
      subject={gymName}
      reasons={REASONS.map((value) => ({ value, label: labels[value] }))}
      whoSees={t('mobile.gymNotice.report.whoSees')}
      sent={t('mobile.gymNotice.report.sent')}
      wasGone={t('mobile.gymNotice.report.wasGone')}
      testID="report-gym-notice"
    />
  );
}
