import { getBoulderGradesForBoard } from '@boardsesh/board-constants/boulder-grade-mapping';
import type { WeekOnBoardStep, WeekOnBoardTag } from '@boardsesh/shared-schema/generated';
import { withGradeAbove, type BoardLevel, type DifficultyBand } from '../board-level/level-rules';

/**
 * The rules behind Trending and New on a board, with no database access.
 * docs/data/trending.md ("The lists") has the reasons.
 */

/** A step with fewer climbs than this falls through to the next one. */
export const MIN_CLIMBS_PER_STEP = 3;
/** A new climb needs this many ascents, unless the climber follows its setter. */
export const NEW_MIN_ASCENTS = 3;
/** Climbs at the climber's best grade that Trending adds above their range. */
export const MAX_CLIMBS_AT_BEST = 2;

/** The grades one climber's lists take on a board. */
export type WeekGrades = {
  /** Their level: what New shows. */
  level: DifficultyBand;
  /** Their level and one V grade up: what Trending shows. */
  withStepUp: DifficultyBand;
  /** The V grade of their hardest send, when it is above all that. */
  best: DifficultyBand | null;
};

function vGradeOf(boardType: string, difficultyId: number): DifficultyBand | null {
  const grades = getBoulderGradesForBoard(boardType);
  const vGrade = grades.find((grade) => grade.difficulty_id === difficultyId)?.v_grade;
  if (!vGrade) {
    return null;
  }
  const difficultyIds = grades.filter((grade) => grade.v_grade === vGrade).map((grade) => grade.difficulty_id);
  return { minDifficultyId: Math.min(...difficultyIds), maxDifficultyId: Math.max(...difficultyIds) };
}

export function weekGrades(boardType: string, level: BoardLevel | null): WeekGrades | null {
  if (!level) {
    return null;
  }
  const { minDifficultyId, maxDifficultyId, bestDifficultyId } = level;
  const withStepUp = withGradeAbove(boardType, level);
  const best = bestDifficultyId === null ? null : vGradeOf(boardType, bestDifficultyId);
  return {
    level: { minDifficultyId, maxDifficultyId },
    withStepUp,
    best: best && best.minDifficultyId > withStepUp.maxDifficultyId ? best : null,
  };
}

export function isInBand(band: DifficultyBand | null, gradeId: number): boolean {
  return band !== null && gradeId >= band.minDifficultyId && gradeId <= band.maxDifficultyId;
}

/** Why this climb is for this climber, or null when it is only on the list for everyone. */
export function weekTag(
  climb: { gradeId: number | null; isProject: boolean },
  grades: WeekGrades | null,
): WeekOnBoardTag | null {
  if (climb.isProject) {
    return 'YOUR_PROJECT';
  }
  if (!grades || climb.gradeId === null) {
    return null;
  }
  if (isInBand(grades.level, climb.gradeId)) {
    return 'IN_YOUR_RANGE';
  }
  if (isInBand(grades.withStepUp, climb.gradeId)) {
    return 'A_STEP_UP';
  }
  return isInBand(grades.best, climb.gradeId) ? 'AT_YOUR_BEST' : null;
}

/** The grades a list was cut to. Null when it holds every grade. */
export function gradesOfStep(
  step: WeekOnBoardStep | null,
  band: DifficultyBand | undefined,
): { minGrade: number; maxGrade: number } | null {
  return step === null || step === 'MONTH_ALL_GRADES' || !band
    ? null
    : { minGrade: band.minDifficultyId, maxGrade: band.maxDifficultyId };
}
