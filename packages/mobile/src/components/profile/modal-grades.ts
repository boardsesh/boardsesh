import type { GradePyramidRow } from '@boardsesh/profile-stats';

/** The second grade counts as "where the volume sits" from this share of the first one's sends. */
export const SECOND_GRADE_MIN_SHARE = 0.5;

export type ModalGrades = {
  /** One or two rows, easier grade first ("V4 and V5"). */
  rows: GradePyramidRow[];
  /** The hardest row in scope (the pyramid's top). */
  hardest: GradePyramidRow;
};

/**
 * Where a climber's volume sits: the grade with the most sends and, when a second grade holds at
 * least half as many, that one too. Ties on count go to the harder grade. Null when there is no
 * graded send (an ungraded-only scope has no pyramid rows).
 */
export function modalGrades(rows: readonly GradePyramidRow[]): ModalGrades | null {
  if (rows.length === 0) {
    return null;
  }
  const ranked = [...rows].sort((left, right) => right.sends - left.sends || right.difficulty - left.difficulty);
  const hardest = rows.reduce((best, row) => (row.difficulty > best.difficulty ? row : best));
  const [first, second] = ranked;
  const picked = second && second.sends >= first.sends * SECOND_GRADE_MIN_SHARE ? [first, second] : [first];
  return { rows: picked.sort((left, right) => left.difficulty - right.difficulty), hardest };
}
