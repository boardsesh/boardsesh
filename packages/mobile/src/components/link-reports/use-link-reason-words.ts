import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import type { BetaLinkReportReason } from '../../lib/link-reports/beta-link-report-requests';

/** What is wrong with a link, in the words of whoever reports it and in ours. Mostly those for a video. */
export function useLinkReasonWords() {
  const { t } = useTranslation('video');
  return useMemo(() => {
    const reported: Record<BetaLinkReportReason, string> = {
      DID_NOT_AGREE: t('report.reason.didNotAgree'),
      ABUSE: t('report.reason.abuse'),
      CHILD_OR_PRIVATE: t('report.reason.childOrPrivate'),
      SPAM: t('linkReport.reason.spam'),
      NOT_THE_CLIMB: t('report.reason.notTheClimb'),
      OTHER: t('report.reason.other'),
    };
    const told: Record<BetaLinkReportReason, string> = {
      DID_NOT_AGREE: t('takenDown.didNotAgree'),
      ABUSE: t('takenDown.abuse'),
      CHILD_OR_PRIVATE: t('takenDown.childOrPrivate'),
      SPAM: t('linkReport.wasSpam'),
      NOT_THE_CLIMB: t('takenDown.notTheClimb'),
      OTHER: t('takenDown.other'),
    };
    return {
      reported: (reason: BetaLinkReportReason) => reported[reason] ?? reported.OTHER,
      /** What whoever added it gets to read. */
      told: (reason: BetaLinkReportReason) => told[reason] ?? told.OTHER,
    };
  }, [t]);
}
