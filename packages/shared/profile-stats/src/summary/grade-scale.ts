import type { GradeDisplayFormat } from '@boardsesh/play-view';
import { getDifficultyMapping, hasOwnGradeScale } from '../grade-mapping';
import type { ProfileGradeRef, ProfileTickFact } from './facts';

// Difficulty ids are one axis on every board, so ticks compare across boards by
// id. Only the labels move: MoonBoard converts Font to V its own way (6A is V2,
// 6A+ is V3), every other board shares one table. With every board chosen, two
// sends at the same id can read as different grades, so a summary grade always
// travels with its board (`ProfileGradeRef`) and these rules order and match it.

const DISPLAY_FORMATS: readonly GradeDisplayFormat[] = ['v-grade', 'font', 'both'];

/**
 * A tick's difficulty id when it has one: null for a missing grade, and for a
 * NaN or infinite one, which no scale can label and GraphQL cannot carry.
 */
export function gradeOf(fact: Pick<ProfileTickFact, 'difficulty'>): number | null {
  const { difficulty } = fact;
  return typeof difficulty === 'number' && Number.isFinite(difficulty) ? difficulty : null;
}

/**
 * Hardest first: the higher id, and at an equal id the grade on the shared
 * scale, which reads at or above MoonBoard's (6A is V3 there, V2 on MoonBoard).
 * Zero for the same id on the same scale, even on two boards.
 */
export function compareGradesHardestFirst(left: ProfileGradeRef, right: ProfileGradeRef): number {
  const scaleRank = (grade: ProfileGradeRef) => (hasOwnGradeScale(grade.boardType) ? 0 : 1);
  return right.difficulty - left.difficulty || scaleRank(right) - scaleRank(left);
}

/** Whether two grades read the same in every display format: the same id, labelled alike on each board's scale. */
export function readsAsSameGrade(left: ProfileGradeRef, right: ProfileGradeRef): boolean {
  return (
    left.difficulty === right.difficulty &&
    DISPLAY_FORMATS.every(
      (format) =>
        getDifficultyMapping(format, left.boardType)[left.difficulty] ===
        getDifficultyMapping(format, right.boardType)[right.difficulty],
    )
  );
}
