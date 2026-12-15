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

/**
 * MoonBoard configuration ids per hold setup and the angle each one stands
 * for, as the MoonBoard catalogue spells them on every problem's
 * `configurations` (`apiId` 2 is "25°" everywhere; 1 and 3 are "40°", on
 * different boards). A list item names its angle only through this pair.
 */
export const SETUP_CONFIGURATION_ANGLES: Readonly<Record<number, Readonly<Record<number, number>>>> = {
  1: { 2: 25, 3: 40 }, // MoonBoard 2016
  15: { 1: 40, 2: 25 }, // MoonBoard Masters 2017
  17: { 1: 40, 2: 25 }, // MoonBoard Masters 2019
  19: { 1: 40 }, // Mini MoonBoard 2020
  21: { 2: 25, 3: 40 }, // MoonBoard 2024
  22: { 1: 40 }, // Mini MoonBoard 2025
  23: { 3: 40 }, // MoonBoard 2010
};

export function catalogClimbUuid(problem: { id: number }): string {
  return uuidv5(`moonboard:${problem.id}`, uuidv5.DNS);
}

/**
 * The per-angle uuid (`moonboard:{id}:{angle}`) from before climb identity
 * became angle-agnostic. Older catalogue climbs are reachable only through an
 * alias in this shape, one per graded angle.
 */
export function legacyCatalogClimbUuid(problem: { id: number; angle: number }): string {
  return uuidv5(`moonboard:${problem.id}:${problem.angle}`, uuidv5.DNS);
}

export function terminalCanonicalUuid(alias: string, byAlias: ReadonlyMap<string, string>): string | undefined {
  const visited = new Set<string>();
  let current = alias;
  while (!visited.has(current)) {
    visited.add(current);
    const next = byAlias.get(current);
    if (!next || next === current) {
      return current;
    }
    current = next;
  }
  return undefined;
}

/**
 * The alias a logbook row or list item reaches its catalogue climb through.
 * `canonical` is undefined only when the problem id's alias chain loops.
 */
export type CatalogueAliasMatch = { canonical: string | undefined; viaAngleAlias: boolean };

/**
 * Follow the problem id's alias to its canonical climb. An older catalogue
 * climb has no id alias, only one per graded angle: then the alias for this
 * `angle`, and never another angle's, is followed instead. A per-angle chain
 * that loops counts as no alias. The caller still checks the climb exists on
 * the layout with statistics at the angle.
 */
export function resolveCatalogueAlias(
  problem: { id: number; angle: number | undefined },
  byAlias: ReadonlyMap<string, string>,
): CatalogueAliasMatch | undefined {
  const idAlias = catalogClimbUuid(problem);
  if (byAlias.has(idAlias)) {
    return { canonical: terminalCanonicalUuid(idAlias, byAlias), viaAngleAlias: false };
  }
  if (problem.angle === undefined) {
    return undefined;
  }
  const angleAlias = legacyCatalogClimbUuid({ id: problem.id, angle: problem.angle });
  const canonical = byAlias.has(angleAlias) ? terminalCanonicalUuid(angleAlias, byAlias) : undefined;
  return canonical ? { canonical, viaAngleAlias: true } : undefined;
}

const difficulties = new Map<string, number>(
  MOONBOARD_GRADES.map((grade) => [grade.value.toUpperCase(), grade.difficultyId]),
);
// Historical MoonBoard grades retained by the catalogue importer.
for (const [grade, difficulty] of [
  ['5A', 13],
  ['5B', 14],
  ['5C', 15],
] as const) {
  difficulties.set(grade, difficulty);
}

export function moonBoardGradeToDifficultyId(grade: string): number | undefined {
  return difficulties.get(grade.trim().toUpperCase());
}
