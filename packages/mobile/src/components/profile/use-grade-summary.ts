import type { GradePyramidRow } from '@boardsesh/profile-stats';
import { useMemo } from 'react';
import { mergeGradeRows, modalGrades, type GradeBar } from './modal-grades';
import { useProfileFormat } from './use-profile-format';

/** One bar per grade label, hardest first, in the climber's grade format. */
export function useGradeBars(rows: readonly GradePyramidRow[]): GradeBar[] {
  const { grade } = useProfileFormat();
  return useMemo(() => mergeGradeRows(rows, (row) => grade(row) ?? ''), [rows, grade]);
}

export type GradeSummaryText = { headline: string; subline: string };

/**
 * What the grade chart says in words: where the volume sits (the one or two grades with the most
 * sends), then the counts and the hardest grade as a fact about the scope. Shared by the Profile card
 * and the Grades screen, so the two never disagree. Null with no graded send.
 */
export function useGradeSummary(
  bars: readonly GradeBar[],
  perspective: 'self' | 'other',
  name?: string,
): GradeSummaryText | null {
  const { t } = useProfileFormat();
  const modal = useMemo(() => modalGrades(bars), [bars]);
  return useMemo(() => {
    if (!modal) {
      return null;
    }
    const [first, second] = modal.rows;
    const names = { first: first.label, second: second ? second.label : '' };
    let headline: string;
    if (perspective === 'other') {
      headline = second
        ? t('mobile.profileSummary.grades.headlineOtherTwo', { ...names, name })
        : t('mobile.profileSummary.grades.headlineOtherOne', { grade: names.first, name });
    } else {
      headline = second
        ? t('mobile.profileSummary.grades.headlineTwo', names)
        : t('mobile.profileSummary.grades.headlineOne', { grade: names.first });
    }
    const counts = modal.rows
      .map((row) => t('mobile.profileSummary.grades.at', { count: row.sends, grade: row.label }))
      .join(', ');
    const subline = modal.rows.includes(modal.hardest)
      ? t('mobile.profileSummary.grades.sublineFlat', { counts })
      : t('mobile.profileSummary.grades.subline', { counts, hardest: modal.hardest.label });
    return { headline, subline };
  }, [modal, perspective, name, t]);
}
