import { useTranslation } from 'react-i18next';
import type { Climb } from '@boardsesh/shared-schema';
import { useGradeFormat } from '../../../hooks/use-grade-format';

/** "Guessing Games · V4+", or the name alone when the climb has no grade to show. */
export function useClimbSubtitle(climb: Climb | null | undefined, boardName: string): string | undefined {
  const { t } = useTranslation('session');
  const { formatGrade } = useGradeFormat();
  if (!climb) {
    return undefined;
  }
  const grade = formatGrade(climb.difficulty, boardName);
  return grade ? t('mobile.climberLogs.sheetSubtitle', { name: climb.name, grade }) : climb.name;
}
