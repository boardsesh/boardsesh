import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import type { BetaLinkReportReason } from '../../lib/link-reports/beta-link-report-requests';
import type { ClimbVideoReportReason } from '../../lib/video-post/climb-video-requests';

type SharedReason = ClimbVideoReportReason & BetaLinkReportReason;

/**
 * The reasons that a video posted here and a link to one have in common. `reported` is what somebody picks who
 * reports it, `told` is what whoever put it on the climb gets to read.
 */
export function useReasonWords(): Record<'reported' | 'told', Record<SharedReason, string>> {
  const { t } = useTranslation('video');
  return useMemo(
    () => ({
      reported: {
        DID_NOT_AGREE: t('report.reason.didNotAgree'),
        ABUSE: t('report.reason.abuse'),
        CHILD_OR_PRIVATE: t('report.reason.childOrPrivate'),
        NOT_THE_CLIMB: t('report.reason.notTheClimb'),
        OTHER: t('report.reason.other'),
      },
      told: {
        DID_NOT_AGREE: t('takenDown.didNotAgree'),
        ABUSE: t('takenDown.abuse'),
        CHILD_OR_PRIVATE: t('takenDown.childOrPrivate'),
        NOT_THE_CLIMB: t('takenDown.notTheClimb'),
        OTHER: t('takenDown.other'),
      },
    }),
    [t],
  );
}
