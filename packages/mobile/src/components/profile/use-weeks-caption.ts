import type { ProfileConsistency, ProfileWeekEntry } from '@boardsesh/profile-stats';
import { useProfileFormat } from './use-profile-format';
import { consistencyLine } from './weekly-bars';

/**
 * "Climbed 9 of the last 12 weeks" and its low-count variants. Never a streak, and a lone or empty
 * stretch never reads "1 of the last 12": that would frame a returning climber as a failure.
 */
export function useWeeksCaption(consistency: ProfileConsistency, weeks: readonly ProfileWeekEntry[]): string {
  const { t } = useProfileFormat();
  switch (consistencyLine(consistency, weeks)) {
    case 'none':
      return t('mobile.profileSummary.weeks.consistencyNone', { total: consistency.totalWeeks });
    case 'thisWeek':
      return t('mobile.profileSummary.weeks.consistencyThisWeek');
    case 'one':
      return t('mobile.profileSummary.weeks.consistencyOne');
    case 'many':
      return t('mobile.profileSummary.weeks.consistency', {
        active: consistency.activeWeeks,
        total: consistency.totalWeeks,
      });
  }
}
