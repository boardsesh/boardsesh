import type { Grade } from '@boardsesh/shared-schema';
import { useMemo } from 'react';
import { useGradeFormat } from '../../hooks/use-grade-format';
import { buildGradeRailStops, type GradeRailStop } from '../../lib/grade-stops';
import { useGrades } from '../../lib/graphql/hooks';

// Kilter and Tension share an identical difficulty-id scale, so one board's grade
// list is the canonical scale for the grade capsule's label, the inline rail and
// the sheet's rail, so they never word a grade differently.
const GRADE_SCALE_BOARD = 'kilter';

// Stable empty grade list so the memo'd rails keep their `grades` prop identity
// while the grade query is still loading (undefined).
const EMPTY_GRADES: Grade[] = [];

export type LogbookGradeScale = {
  /** The canonical grade list; empty (and identity-stable) while it loads. */
  grades: Grade[];
  /** The grade rail's stops in the climber's grade format, for capsule and token labels. */
  gradeStops: GradeRailStop[];
};

/** One grade scale for the Logbook's grade capsule, its inline rail and the filter sheet. */
export function useLogbookGradeScale(): LogbookGradeScale {
  const { data } = useGrades(GRADE_SCALE_BOARD);
  const grades = data ?? EMPTY_GRADES;
  const { gradeFormat } = useGradeFormat();
  const gradeStops = useMemo(() => buildGradeRailStops(grades, gradeFormat, GRADE_SCALE_BOARD), [grades, gradeFormat]);
  return useMemo(() => ({ grades, gradeStops }), [grades, gradeStops]);
}
