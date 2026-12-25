import { useTranslation } from 'react-i18next';
import type { BetaLink } from '@boardsesh/shared-schema';
import type { BetaLinkReportReason } from '../../lib/link-reports/beta-link-report-requests';
import { comesOffEverywhere, LINK_REPORT_REASONS, siteOf } from '../../lib/link-reports/report-link';
import { ReportSheet, type ReportSheetControls } from '../report-problem/ReportSheet';
import { useLinkReasonWords } from './use-link-reason-words';

type ReportLinkSheetProps = Omit<ReportSheetControls<BetaLinkReportReason>, 'climberName'> & {
  link: Pick<BetaLink, 'link' | 'foreign_username'>;
  climbName: string;
};

/** "What's wrong?" about a link to Instagram or TikTok on a climb. */
export default function ReportLinkSheet({ link, climbName, ...controls }: ReportLinkSheetProps) {
  const { t } = useTranslation('video');
  const { reported } = useLinkReasonWords();
  const poster = link.foreign_username?.trim();
  return (
    <ReportSheet
      {...controls}
      title={t('linkReport.title')}
      subject={poster ? t('report.subject', { name: `@${poster}`, climb: climbName }) : climbName}
      reasons={LINK_REPORT_REASONS.map((value) => ({
        value,
        label: reported(value),
        sent: comesOffEverywhere(value) ? undefined : t('linkReport.sentThisClimb'),
      }))}
      climberName={null}
      isBlocked
      whoSees={t('linkReport.whoSees', { site: siteOf(link.link) })}
      sent={t('linkReport.sent')}
      wasGone={t('linkReport.wasGone')}
      testID="report-link"
    />
  );
}
