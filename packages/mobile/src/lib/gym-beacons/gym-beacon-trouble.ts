import { extractGraphqlCode, isGraphqlRateLimitedError } from '../graphql/extract-error-message';

/** Why a change to a gym's devices did not go through. For `failed` nobody knows, and it can be saved all the same. */
export type GymBeaconTrouble = 'exists' | 'limit' | 'probation' | 'noStaff' | 'off' | 'refused' | 'busy' | 'failed';

/** What the server refuses on purpose (docs/product/gym-beacons.md, "Who can register one"). */
const REFUSALS: ReadonlyMap<string, GymBeaconTrouble> = new Map([
  ['GYM_BEACON_EXISTS', 'exists'],
  ['GYM_BEACON_LIMIT', 'limit'],
  ['GYM_CLAIM_PROBATION', 'probation'],
  ['GYM_HAS_NO_STAFF', 'noStaff'],
  ['GYM_BEACONS_CLOSED', 'off'],
]);

const BREAKDOWNS: ReadonlySet<string> = new Set(['INTERNAL_SERVER_ERROR', 'SERVICE_UNAVAILABLE']);

export function gymBeaconTrouble(error: unknown): GymBeaconTrouble {
  if (isGraphqlRateLimitedError(error)) {
    return 'busy';
  }
  const code = extractGraphqlCode(error);
  if (code === null || BREAKDOWNS.has(code)) {
    return 'failed';
  }
  return REFUSALS.get(code) ?? 'refused';
}
