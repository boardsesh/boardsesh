// Whether the recap route may play, wait, or must close. A deep link reaches
// `/profile-recap` with no Profile in front of it: with the flag off, signed
// out, naming another climber or a year no recap can cover, it closes before
// anything is fetched.

/** No board app this recap could describe kept a logbook before this, as the share card reads it. */
export const RECAP_EARLIEST_YEAR = 2000;

export type RecapRouteGate = 'wait' | 'close' | 'open';

export type RecapRouteGateInput = {
  flagsResolved: boolean;
  /** `profile-summary`, read `=== true`. */
  enabled: boolean;
  authLoading: boolean;
  authenticated: boolean;
  /** The link's `userId` param, if any. The route only ever plays your own recap. */
  linkUserId: string | null;
  /** Your id once the profile query answers; null before. */
  ownUserId: string | null;
  /** The link's `year`, read by `recapYearParam`; null for the month recap. */
  year?: number | null | 'invalid';
};

export function recapRouteGate({
  flagsResolved,
  enabled,
  authLoading,
  authenticated,
  linkUserId,
  ownUserId,
  year = null,
}: RecapRouteGateInput): RecapRouteGate {
  if (!flagsResolved) {
    return 'wait';
  }
  if (!enabled || year === 'invalid') {
    return 'close';
  }
  if (authLoading) {
    return 'wait';
  }
  if (!authenticated) {
    return 'close';
  }
  if (linkUserId !== null) {
    if (ownUserId === null) {
      return 'wait';
    }
    if (linkUserId !== ownUserId) {
      return 'close';
    }
  }
  return 'open';
}

/**
 * A route param as one string, or null when absent or empty. A repeated param
 * (`?userId=a&userId=b`) joins into a value no account has, so the gate closes.
 */
export function singleParam(value: string | string[] | undefined): string | null {
  const joined = Array.isArray(value) ? value.join(',') : value;
  return joined ? joined : null;
}

/**
 * The route's `year` param as the year to play: null when the link names none (the month
 * recap), `invalid` for anything but four digits from 2000 to the current year.
 */
export function recapYearParam(value: string | null, currentYear: number): number | null | 'invalid' {
  if (value === null) {
    return null;
  }
  if (!/^\d{4}$/.test(value)) {
    return 'invalid';
  }
  const year = Number(value);
  return year >= RECAP_EARLIEST_YEAR && year <= currentYear ? year : 'invalid';
}
