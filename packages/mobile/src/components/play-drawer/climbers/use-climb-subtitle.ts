import type { Climb } from '@boardsesh/shared-schema';
import { formatClimbSubtitle } from '../logbook/log-lines';
import { useGradeFormat } from '../../../hooks/use-grade-format';

/** "V4+ · Guessing Games", or the name alone when the climb has no grade to show. */
export function useClimbSubtitle(climb: Climb | null | undefined, boardName: string): string | undefined {
  const { formatGrade } = useGradeFormat();
  return climb ? formatClimbSubtitle(climb.name, formatGrade(climb.difficulty, boardName)) : undefined;
}
