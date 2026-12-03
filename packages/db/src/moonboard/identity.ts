import { v5 as uuidv5 } from 'uuid';
import { MOONBOARD_GRADES } from '@boardsesh/board-config';

/** Manufacturer hold setup IDs mapped to Boardsesh's established layouts. */
export const HOLDSETUP_TO_LAYOUT: Readonly<Record<number, number>> = {
  1: 2,
  15: 4,
  17: 5,
  19: 6,
  21: 3,
  22: 7,
  23: 1,
};

export function catalogClimbUuid(problem: { id: number }): string {
  return uuidv5(`moonboard:${problem.id}`, uuidv5.DNS);
}

export function terminalCanonicalUuid(alias: string, byAlias: ReadonlyMap<string, string>): string | undefined {
  const visited = new Set<string>();
  let current = alias;
  while (!visited.has(current)) {
    visited.add(current);
    const next = byAlias.get(current);
    if (!next || next === current) return current;
    current = next;
  }
  return undefined;
}

const difficulties = new Map<string, number>(
  MOONBOARD_GRADES.map((grade) => [grade.value.toUpperCase(), grade.difficultyId]),
);
// Historical MoonBoard grades retained by the catalogue importer.
for (const [grade, difficulty] of [
  ['5A', 13],
  ['5B', 14],
  ['5C', 15],
] as const)
  difficulties.set(grade, difficulty);

export function moonBoardGradeToDifficultyId(grade: string): number | undefined {
  return difficulties.get(grade.trim().toUpperCase());
}
