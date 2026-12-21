/**
 * The contributor level, "Rung" (owner decision 1). A geometric ladder over
 * lifetime points: 10, 40, 100, 250, 600, 1,500, 3,500, 8,000, 18,000, then
 * each floor 2.25 times the last. There is no rung below 10 points. The
 * numbers are confirmed after the replica dry run (decision 5) and never go
 * in public copy.
 */

/** Floors of Rung 1 to Rung 9. */
export const RUNG_FLOORS = [10, 40, 100, 250, 600, 1500, 3500, 8000, 18_000] as const;

/** Each floor past the table is the previous floor times this, rounded. */
export const RUNG_GROWTH_AFTER_TABLE = 2.25;

/** The lowest rung's floor: "First rung at 10 points". */
export const FIRST_RUNG_AT = RUNG_FLOORS[0];

/** Floor of `rung` (1-based). */
export function rungFloor(rung: number): number {
  if (!Number.isInteger(rung) || rung < 1) {
    throw new Error(`contribution-points: no rung ${rung}`);
  }
  if (rung <= RUNG_FLOORS.length) {
    return RUNG_FLOORS[rung - 1];
  }
  let floor: number = RUNG_FLOORS[RUNG_FLOORS.length - 1];
  for (let step = RUNG_FLOORS.length; step < rung; step++) {
    floor = Math.round(floor * RUNG_GROWTH_AFTER_TABLE);
  }
  return floor;
}

export type RungStanding = {
  /** Null below 10 points: no "Rung 0". */
  rung: number | null;
  /** Floor of the current rung, null below 10 points. */
  floor: number | null;
  /** Points at which the next rung starts. */
  next: number;
};

export function rungFor(lifetimePoints: number): RungStanding {
  if (lifetimePoints < FIRST_RUNG_AT) {
    return { rung: null, floor: null, next: FIRST_RUNG_AT };
  }
  let rung = 1;
  while (rungFloor(rung + 1) <= lifetimePoints) {
    rung++;
  }
  return { rung, floor: rungFloor(rung), next: rungFloor(rung + 1) };
}
