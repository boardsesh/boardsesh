import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import type { BetaLinkReportReason } from '../../lib/link-reports/beta-link-report-requests';
import { useReasonWords } from '../report-problem/use-reason-words';

/** What is wrong with a link, in the words of whoever reports it and in ours. */
export function useLinkReasonWords() {
  const { t } = useTranslation('video');
  const shared = useReasonWords();
  return useMemo(() => {
    const reported: Record<BetaLinkReportReason, string> = { ...shared.reported, SPAM: t('linkReport.reason.spam') };
    const told: Record<BetaLinkReportReason, string> = { ...shared.told, SPAM: t('linkReport.wasSpam') };
    return {
      reported: (reason: BetaLinkReportReason) => reported[reason] ?? reported.OTHER,
      /** What whoever added it gets to read. */
      told: (reason: BetaLinkReportReason) => told[reason] ?? told.OTHER,
    };
  }, [t, shared]);
}
