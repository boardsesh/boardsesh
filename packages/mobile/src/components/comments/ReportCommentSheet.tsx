import { useTranslation } from 'react-i18next';
import type { CommentReportReason } from '../../lib/comments/comment-requests';
import { ReportSheet, type ReportSheetControls } from '../report-problem/ReportSheet';

/** In the order of the server. */
const REASONS = [
  'ABUSE',
  'SEXUAL',
  'CHILD_OR_PRIVATE',
  'SPAM',
  'OTHER',
] as const satisfies readonly CommentReportReason[];

/** "What's wrong?" about a comment. */
export default function ReportCommentSheet(props: ReportSheetControls<CommentReportReason>) {
  const { t } = useTranslation('common');
  const labels: Record<CommentReportReason, string> = {
    ABUSE: t('comment.report.reason.abuse'),
    SEXUAL: t('comment.report.reason.sexual'),
    CHILD_OR_PRIVATE: t('comment.report.reason.childOrPrivate'),
    SPAM: t('comment.report.reason.spam'),
    OTHER: t('comment.report.reason.other'),
  };
  return (
    <ReportSheet
      {...props}
      title={t('comment.report.title')}
      subject={props.climberName}
      reasons={REASONS.map((value) => ({ value, label: labels[value] }))}
      sent={t('comment.report.sent')}
      wasGone={t('comment.report.wasGone')}
      testID="report-comment"
    />
  );
}
