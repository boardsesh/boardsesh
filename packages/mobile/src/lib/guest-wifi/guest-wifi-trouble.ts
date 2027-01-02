import { extractGraphqlCode, readGraphqlRateLimit } from '../graphql/extract-error-message';

/**
 * Why there is no password. `notHere`: the server couldn't tell that they are at the gym, or won't say what else it
 * is. `limit`: too many gyms for now, with how long that takes when the server says so. `unreadable`: for staff,
 * who have to save it again.
 */
export type PasswordTrouble =
  | { kind: 'notHere' | 'unavailable' | 'unreadable' | 'failed' }
  | { kind: 'limit'; retryAfterSeconds: number | null };

export function passwordTrouble(error: unknown): PasswordTrouble {
  const limit = readGraphqlRateLimit(error);
  if (limit !== null) {
    return { kind: 'limit', retryAfterSeconds: limit.retryAfterSeconds };
  }
  switch (extractGraphqlCode(error)) {
    case 'SERVICE_UNAVAILABLE':
      return { kind: 'unavailable' };
    case 'GYM_WIFI_PASSWORD_UNREADABLE':
      return { kind: 'unreadable' };
    default:
      return { kind: 'failed' };
  }
}

/** Why it wasn't saved. `failed`: nobody knows, and it can be saved all the same. */
export type SaveWifiTrouble =
  | 'name'
  | 'password'
  | 'noStaff'
  | 'probation'
  | 'notStaff'
  | 'off'
  | 'busy'
  | 'unavailable'
  | 'failed';

/** What the server refuses on purpose (docs/product/gym-guest-wifi.md, "Errors"). */
const REFUSALS: ReadonlyMap<string, SaveWifiTrouble> = new Map([
  ['GYM_WIFI_NAME', 'name'],
  ['GYM_WIFI_PASSWORD', 'password'],
  ['GYM_HAS_NO_STAFF', 'noStaff'],
  ['GYM_CLAIM_PROBATION', 'probation'],
  ['FORBIDDEN', 'notStaff'],
  ['FEATURE_DISABLED', 'off'],
  ['RATE_LIMITED', 'busy'],
  ['SERVICE_UNAVAILABLE', 'unavailable'],
]);

export const saveWifiTrouble = (error: unknown): SaveWifiTrouble =>
  REFUSALS.get(extractGraphqlCode(error) ?? '') ?? 'failed';
