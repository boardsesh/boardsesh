import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import type { ClimberReportReason } from '../../lib/user-reports/climber-report-requests';

/** The row that reports a climber, and the reasons in the words they pick and the admins read. */
export function useClimberReportWords() {
  const { t } = useTranslation('settings');
  return useMemo(() => {
    const reasons: Record<ClimberReportReason, string> = {
      NAME_OR_PICTURE: t('reportClimber.reason.nameOrPicture'),
      BULLYING: t('reportClimber.reason.bullying'),
      PRETENDING: t('reportClimber.reason.pretending'),
      OTHER: t('reportClimber.reason.other'),
    };
    return {
      reasons,
      action: (displayName: string | null | undefined) => {
        const name = displayName?.trim();
        return name ? t('reportClimber.action', { name }) : t('reportClimber.actionUnknown');
      },
    };
  }, [t]);
}
