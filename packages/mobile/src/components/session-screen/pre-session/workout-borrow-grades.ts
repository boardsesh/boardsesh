import type { GeneratorGradeScale } from '@boardsesh/playlist-generator';
import type { PreviewSlot } from './workout-preview-pool';

// Where a preview row whose own grade ran short may take a climb from instead:
// its band mates, then nearby grades on the board's scale, nearest first.

/**
 * Where a grade that runs short looks next, in places on the grade scale: one
 * easier, one harder, two easier, two harder. Warm-up and cool-down slots take
 * the easier steps only (`slotBorrowsStep`). Steps walk the scale's order, not
 * the difficulty ids, which are not dense (MoonBoard and Woods skip ids). A
 * borrowed climb keeps every filter of its slot.
 */
export const BORROW_GRADE_STEPS: readonly number[] = [-1, 1, -2, 2];

/**
 * Sections that only borrow easier climbs. A warm-up or cool-down climb from a
 * harder grade defeats the point of it: a V7 warm-up for a V7 ladder is no
 * warm-up. Such a slot stays empty before it takes a harder climb.
 */
const EASIER_ONLY_SECTIONS: ReadonlySet<PreviewSlot['section']> = new Set(['warmUp', 'coolDown']);

/** Whether `slot` may borrow `step` places along the grade scale (`BORROW_GRADE_STEPS`). */
function slotBorrowsStep(slot: PreviewSlot, step: number): boolean {
  return step < 0 || !EASIER_ONLY_SECTIONS.has(slot.section);
}

/**
 * The grade `step` places from `grade` on `grades`, or null past either end of
 * the scale or for a grade the scale does not hold.
 */
export function borrowedGrade(grades: GeneratorGradeScale, grade: number, step: number): number | null {
  const position = grades.findIndex((entry) => entry.difficulty_id === grade);
  if (position === -1) {
    return null;
  }
  return grades[position + step]?.difficulty_id ?? null;
}

export function borrowScaleFor(grades: GeneratorGradeScale): GeneratorGradeScale {
  return grades;
}

/** The other grades in `slot`'s band (`PreviewSlot.band`), nearest first. Empty without a band. */
export function bandMates(slot: PreviewSlot): number[] {
  if (!slot.band) {
    return [];
  }
  return slot.band
    .filter((grade) => grade !== slot.grade)
    .sort((left, right) => Math.abs(left - slot.grade) - Math.abs(right - slot.grade) || left - right);
}

/**
 * `slot` at each grade it may borrow from, nearest first: its band mates, then
 * every step of `steps`, by default `BORROW_GRADE_STEPS`, skipping a grade
 * already listed.
 */
export function borrowSources(
  slot: PreviewSlot,
  grades: GeneratorGradeScale,
  steps: readonly number[] = BORROW_GRADE_STEPS,
): PreviewSlot[] {
  const mates = bandMates(slot);
  const sources: PreviewSlot[] = mates.map((grade) => ({ ...slot, grade }));
  for (const step of steps) {
    const source = borrowSlotAt(slot, grades, step);
    if (source && !mates.includes(source.grade)) {
      sources.push(source);
    }
  }
  return sources;
}

/** `slot` moved `step` places along `grades`, or null when it may not borrow there or the scale ends. */
export function borrowSlotAt(slot: PreviewSlot, grades: GeneratorGradeScale, step: number): PreviewSlot | null {
  if (!slotBorrowsStep(slot, step)) {
    return null;
  }
  const grade = borrowedGrade(grades, slot.grade, step);
  return grade === null ? null : { ...slot, grade };
}
