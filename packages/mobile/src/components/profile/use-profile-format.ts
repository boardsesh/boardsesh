import type { ResolvedProfileScope } from '@boardsesh/profile-stats';
import { useCallback, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useGradeFormat } from '../../hooks/use-grade-format';
import { getCachedDateTimeFormat } from '../../lib/intl-formatter-cache';
import { monthStartUtc, periodLabel } from './scope-label';

export type CountKind = 'sends' | 'days' | 'sessions';

/**
 * Locale-aware text for the Profile summary views: counts with their plural form, months and
 * dates read in UTC (a calendar day is the same day everywhere), and grades in the climber's
 * grade format. Every view formats through this one hook so they cannot disagree.
 */
export function useProfileFormat() {
  const { t, i18n } = useTranslation('you');
  const { formatGradeByDifficultyId } = useGradeFormat();
  const language = i18n.language;

  const count = useCallback(
    (kind: CountKind, value: number): string => {
      switch (kind) {
        case 'sends':
          return t('mobile.profileSummary.counts.sends', { count: value });
        case 'days':
          return t('mobile.profileSummary.counts.days', { count: value });
        case 'sessions':
          return t('mobile.profileSummary.counts.sessions', { count: value });
      }
    },
    [t],
  );

  const monthName = useCallback(
    (month: string) =>
      getCachedDateTimeFormat(language, { month: 'long', timeZone: 'UTC' }).format(monthStartUtc(month)),
    [language],
  );
  const monthShort = useCallback(
    (month: string) =>
      getCachedDateTimeFormat(language, { month: 'short', timeZone: 'UTC' }).format(monthStartUtc(month)),
    [language],
  );
  const monthWithYear = useCallback(
    (month: string) =>
      getCachedDateTimeFormat(language, { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(
        monthStartUtc(month),
      ),
    [language],
  );
  /** `YYYY-MM-DD` as "Dec 12". */
  const shortDate = useCallback(
    (date: string) => {
      const [year, month, day] = date.split('-').map(Number);
      return getCachedDateTimeFormat(language, { month: 'short', day: 'numeric', timeZone: 'UTC' }).format(
        new Date(Date.UTC(year, month - 1, day)),
      );
    },
    [language],
  );
  const grade = useCallback(
    (ref: { difficulty: number; boardType: string | null } | null): string | null =>
      ref ? formatGradeByDifficultyId(ref.difficulty, ref.boardType) : null,
    [formatGradeByDifficultyId],
  );
  const scopeText = useCallback(
    (scope: Pick<ResolvedProfileScope, 'period' | 'month' | 'year'>) =>
      periodLabel(scope, { monthWithYear, allTime: t('mobile.profileSummary.scope.allTime') }),
    [monthWithYear, t],
  );

  return useMemo(
    () => ({ t, language, count, monthName, monthShort, monthWithYear, shortDate, grade, scopeText }),
    [t, language, count, monthName, monthShort, monthWithYear, shortDate, grade, scopeText],
  );
}
