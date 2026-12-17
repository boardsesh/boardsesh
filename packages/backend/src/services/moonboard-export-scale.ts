import { MOONBOARD_GRADES, MOONBOARD_LAYOUTS } from '@boardsesh/board-config';
const GRADE_TO_DIFFICULTY_ID = new Map<string, number>(
  MOONBOARD_GRADES.flatMap((grade) => [
    [grade.value.toUpperCase(), grade.difficultyId],
    [grade.label.split('/')[0].toUpperCase(), grade.difficultyId],
  ]),
);

// Grades the MoonBoard picker no longer offers but an older export can still
// carry; keep them importable on the shared ids the catalog importer uses.
GRADE_TO_DIFFICULTY_ID.set('5A', 13);
GRADE_TO_DIFFICULTY_ID.set('5B', 14);
GRADE_TO_DIFFICULTY_ID.set('5C', 15);
// Moon's 25° 2024 problems export their easiest grade as a bare "5"; the
// catalogue stores those climbs at the same difficulty as 5+.
GRADE_TO_DIFFICULTY_ID.set('5', 13);

export function moonBoardGradeToDifficultyId(grade: string): number | undefined {
  return GRADE_TO_DIFFICULTY_ID.get(grade.trim().toUpperCase());
}

function normalizeLayoutName(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]/g, '');
}

const LAYOUT_ID_BY_SETUP_NAME = new Map<string, number>(
  Object.values(MOONBOARD_LAYOUTS).map((layout) => [normalizeLayoutName(layout.name), layout.id]),
);

/** Maps Moon's "Setup" column ("MoonBoard 2016", "MoonBoard Masters 2017") to our layout id. */
export function moonBoardLayoutIdForSetup(setup: string): number | undefined {
  return LAYOUT_ID_BY_SETUP_NAME.get(normalizeLayoutName(setup));
}
