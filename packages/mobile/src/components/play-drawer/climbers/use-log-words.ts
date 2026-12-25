import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import type { ClimberLog } from './climber-log-model';
import { getGradeLabel } from '../../../lib/grade-label';
import { useGradeFormat } from '../../../hooks/use-grade-format';

/** Punctuation between the parts of a line, the same in every language. */
export const LOG_LINE_SEPARATOR = ' · ';

/**
 * True when the log carries a grade, at the board's angle, that is not the
 * climb's. A grade given at another angle never counts: the caller only knows
 * the climb's grade at the board's angle. With no climb grade to compare against
 * (`climbGradeId` null), any grade at the board's angle counts, so it is shown
 * rather than dropped.
 */
export function gradeDisagrees(log: ClimberLog, boardAngle: number, climbGradeId: number | null): boolean {
  return log.angle === boardAngle && log.difficulty != null && log.difficulty !== climbGradeId;
}

export type LogWords = {
  /** "Sent in 4 · 40°". Everything is said in words: no status disc, no pill. */
  result: (log: ClimberLog) => string;
  /** "graded it V4" when they disagree with the climb's grade, or null. */
  graded: (log: ClimberLog) => string | null;
};

/** The words a climber's log is told in, the same on the card, in the list and in the thread. */
export function useLogWords(boardName: string, boardAngle: number, climbGradeId: number | null): LogWords {
  const { t } = useTranslation('session');
  const { formatGradeByDifficultyId } = useGradeFormat();
  return useMemo(() => {
    const howItWent = (log: ClimberLog): string => {
      if (log.status === 'flash') {
        return t('mobile.climberLogs.resultFlash');
      }
      // Imported logs can carry 0 tries; a log is always at least one.
      const count = Math.max(1, log.attemptCount);
      return log.status === 'send'
        ? t('mobile.climberLogs.resultSentIn', { count })
        : t('mobile.climberLogs.resultNoSend', { count });
    };
    return {
      result: (log) => `${howItWent(log)}${LOG_LINE_SEPARATOR}${log.angle}°`,
      graded: (log) => {
        if (log.difficulty == null || !gradeDisagrees(log, boardAngle, climbGradeId)) {
          return null;
        }
        const grade = formatGradeByDifficultyId(log.difficulty, boardName) || getGradeLabel(log.difficulty, boardName);
        return grade ? t('mobile.climberLogs.gradedIt', { grade }) : null;
      },
    };
  }, [t, formatGradeByDifficultyId, boardName, boardAngle, climbGradeId]);
}
