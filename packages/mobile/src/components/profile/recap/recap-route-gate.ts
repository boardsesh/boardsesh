// Whether the recap route may play, wait, or must close. A deep link reaches
// `/profile-recap` with no Profile in front of it: with the flag off, signed
// out, or naming another climber, it closes before anything is fetched.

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
};

export function recapRouteGate({
  flagsResolved,
  enabled,
  authLoading,
  authenticated,
  linkUserId,
  ownUserId,
}: RecapRouteGateInput): RecapRouteGate {
  if (!flagsResolved) {
    return 'wait';
  }
  if (!enabled) {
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
