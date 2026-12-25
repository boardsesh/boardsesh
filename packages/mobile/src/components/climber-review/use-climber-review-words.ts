import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import type {
  ClimberReport,
  ClimberReportDecision,
  ClimberReportReason,
} from '../../lib/user-reports/climber-report-requests';

/** What the queue says about reports on a climber. A report is in the words it was sent with. */
export function useClimberReviewWords() {
  const { t } = useTranslation('video');
  const { t: settings } = useTranslation('settings');
  return useMemo(() => {
    const reported: Record<ClimberReportReason, string> = {
      NAME_OR_PICTURE: settings('reportClimber.reason.nameOrPicture'),
      BULLYING: settings('reportClimber.reason.bullying'),
      PRETENDING: settings('reportClimber.reason.pretending'),
      OTHER: settings('reportClimber.reason.other'),
    };
    const decisions: Record<ClimberReportDecision, string> = {
      DEALT_WITH: t('review.climbers.dealtWith'),
      NOTHING_TO_DO: t('review.climbers.nothing'),
    };
    return {
      reported: (reason: ClimberReportReason) => reported[reason] ?? reported.OTHER,
      /** On the menu, and on a report that was answered. */
      decision: (decision: ClimberReportDecision) => decisions[decision],
      /** What the reporter saw and an admin no longer sees. */
      sinceThen: ({ nameThen, pictureChanged }: Pick<ClimberReport, 'nameThen' | 'pictureChanged'>) => [
        ...(nameThen ? [t('review.climbers.nameThen', { name: nameThen })] : []),
        ...(pictureChanged ? [t('review.climbers.pictureChanged')] : []),
      ],
    };
  }, [t, settings]);
}
