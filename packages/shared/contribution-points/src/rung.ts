/**
 * The contributor level, "Rung" (owner decision 1), over lifetime points of
 * every category. The provisional ladder lives in `values.ts`
 * (`science-alignment.md` section 5): 25, 60, 125, 250, 500, 1,000, 2,000,
 * 4,000, 8,000, 16,000, then each floor doubles. There is no rung below the
 * first floor. Recalibrated after the replica dry run, never in public copy.
 */
import { REFERRAL_DISPLAY_FLOOR } from './guards';
import { RUNG_FLOORS, RUNG_GROWTH_AFTER_TABLE } from './values';

/** The lowest rung's floor. */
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
  /** Null below the first floor: no "Rung 0". */
  rung: number | null;
  /** Floor of the current rung, null below the first floor. */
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

/** A `contribution_totals` row. `helpPoints` is karma (#8422). */
export type ContributionTotals = {
  lifetimePoints: number;
  climbingPoints: number;
  settingPoints: number;
  helpPoints: number;
  communityPoints: number;
};

/** Community points and referral history show only from Codex's 5 counted signups (non-excluded referrals). */
export function showsReferrals(countedSignups: number): boolean {
  return countedSignups >= REFERRAL_DISPLAY_FLOOR;
}

/**
 * The totals anyone may see, the inviter included (`science-alignment.md`
 * 4.4). Below 5 counted signups community points are left out of the total,
 * the split and so the rung: a visible +10 would reveal one invitee's
 * activity. The ledger still holds them; nothing is revoked (D9).
 */
export function displayedTotals(totals: ContributionTotals, countedSignups: number): ContributionTotals {
  if (showsReferrals(countedSignups)) {
    return totals;
  }
  return { ...totals, lifetimePoints: totals.lifetimePoints - totals.communityPoints, communityPoints: 0 };
}
