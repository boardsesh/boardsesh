import type { GradePyramidRow, ProfileAngleCount } from '@boardsesh/profile-stats';

export type BoardGradeRows = { boardType: string; rows: GradePyramidRow[] };

/**
 * The pyramid's rows grouped by board, in the order the boards first appear (the summary orders rows
 * hardest first). A single board has nothing to break down, so it returns no groups: the Grades
 * screen shows the per-board section only when the climber has sends on more than one board family.
 */
export function gradeRowsByBoard(rows: readonly GradePyramidRow[]): BoardGradeRows[] {
  const groups = new Map<string, GradePyramidRow[]>();
  for (const row of rows) {
    const group = groups.get(row.boardType);
    if (group) {
      group.push(row);
    } else {
      groups.set(row.boardType, [row]);
    }
  }
  if (groups.size < 2) {
    return [];
  }
  return [...groups.entries()].map(([boardType, boardRows]) => ({ boardType, rows: boardRows }));
}

/** Angles with a send. The angle section needs at least two of them to say anything. */
export function anglesWithSends(angles: readonly ProfileAngleCount[]): ProfileAngleCount[] {
  const withSends = angles.filter((angle) => angle.sends > 0);
  return withSends.length > 1 ? withSends : [];
}
