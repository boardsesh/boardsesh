import { describe, expect, it } from 'vitest';
import { gymBeaconTrouble } from '../gym-beacon-trouble';

const answer = (code: string) => ({ response: { status: 200, errors: [{ message: code, extensions: { code } }] } });

describe('why a device wasn’t saved', () => {
  it.each([
    ['GYM_BEACON_EXISTS', 'exists'],
    ['GYM_BEACON_LIMIT', 'limit'],
    ['GYM_CLAIM_PROBATION', 'probation'],
    ['GYM_HAS_NO_STAFF', 'noStaff'],
    ['GYM_BEACONS_CLOSED', 'off'],
    ['RATE_LIMITED', 'busy'],
    ['BAD_USER_INPUT', 'refused'],
    ['NOT_FOUND', 'refused'],
    // It may be saved for all we know.
    ['INTERNAL_SERVER_ERROR', 'failed'],
  ])('%s is %s', (code, trouble) => {
    expect(gymBeaconTrouble(answer(code))).toBe(trouble);
  });

  it('is unknown when no answer came', () => {
    expect(gymBeaconTrouble(new TypeError('Network request failed'))).toBe('failed');
  });
});
