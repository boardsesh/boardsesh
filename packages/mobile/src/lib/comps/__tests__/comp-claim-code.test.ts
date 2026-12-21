import { describe, expect, it } from 'vitest';
import { compClaimCode, compClaimCodeClock, compClaimCodeState, type CompClaimCodeInput } from '../comp-claim-code';

// The claim code's countdown on the staff phone (epic #8916): when it runs out,
// what the sheet says each minute, and which state wins.

const MINUTE = 60_000;
const REQUESTED_AT = 1_700_000_000_000;

/** A code shaped like the backend's: base64url(JSON payload) + '.' + signature. */
function token(payload: Record<string, unknown>): string {
  return `${Buffer.from(JSON.stringify(payload)).toString('base64url')}.c2lnbmF0dXJl`;
}

// Minted on a server clock 40 minutes behind this phone.
const SERVER_IAT = 1_699_997_600;
const CODE = token({ entrantUuid: 'entrant-1', iat: SERVER_IAT, exp: SERVER_IAT + 900 });

describe('compClaimCode', () => {
  it('counts the 15 minutes from when the request left, whatever the server clock says', () => {
    const code = compClaimCode({ token: CODE, expiresAt: '2023-11-14T21:00:00.000Z' }, 'comp-1', REQUESTED_AT);
    expect(code.expiresAtMs).toBe(REQUESTED_AT + 15 * MINUTE);
  });

  it('holds the claim link with the comp', () => {
    const code = compClaimCode({ token: CODE, expiresAt: '' }, 'comp-1', REQUESTED_AT);
    expect(code.link).toBe(`com.boardsesh.app://comps/claim?token=${encodeURIComponent(CODE)}&comp=comp-1`);
  });

  it("falls back to the server's expiry when the code doesn't say how long it lasts", () => {
    const expiresAt = new Date(REQUESTED_AT + 10 * MINUTE).toISOString();
    expect(compClaimCode({ token: 'opaque', expiresAt }, null, REQUESTED_AT).expiresAtMs).toBe(
      REQUESTED_AT + 10 * MINUTE,
    );
  });

  it('falls back to 15 minutes when neither says', () => {
    expect(compClaimCode({ token: 'opaque', expiresAt: 'soon' }, null, REQUESTED_AT).expiresAtMs).toBe(
      REQUESTED_AT + 15 * MINUTE,
    );
  });
});

describe('compClaimCodeClock', () => {
  const expiresAt = REQUESTED_AT + 15 * MINUTE;

  it('says 15 minutes for a fresh code and ticks when it drops to 14', () => {
    expect(compClaimCodeClock(expiresAt, REQUESTED_AT)).toEqual({
      expired: false,
      minutesLeft: 15,
      nextChangeInMs: MINUTE,
    });
  });

  it('rounds part of a minute up', () => {
    expect(compClaimCodeClock(expiresAt, expiresAt - 14.5 * MINUTE)).toEqual({
      expired: false,
      minutesLeft: 15,
      nextChangeInMs: 30_000,
    });
  });

  it('says 1 more minute in the last 60 seconds, then ticks as it runs out', () => {
    expect(compClaimCodeClock(expiresAt, expiresAt - 20_000)).toEqual({
      expired: false,
      minutesLeft: 1,
      nextChangeInMs: 20_000,
    });
  });

  it('has run out at its expiry and after', () => {
    expect(compClaimCodeClock(expiresAt, expiresAt)).toEqual({ expired: true });
    expect(compClaimCodeClock(expiresAt, expiresAt + MINUTE)).toEqual({ expired: true });
  });
});

describe('compClaimCodeState', () => {
  const code = { link: 'com.boardsesh.app://comps/claim?token=x', expiresAtMs: REQUESTED_AT + 15 * MINUTE };
  const base: CompClaimCodeInput = { hasAccount: false, pending: false, failure: null, code, nowMs: REQUESTED_AT };

  it('shows the code and its minutes while it works', () => {
    expect(compClaimCodeState(base)).toEqual({ kind: 'ready', link: code.link, minutesLeft: 15 });
  });

  it('says it ran out once the minutes are up', () => {
    expect(compClaimCodeState({ ...base, nowMs: code.expiresAtMs })).toEqual({ kind: 'expired' });
  });

  it('is making a code before the first answer and while a new one is on its way', () => {
    expect(compClaimCodeState({ ...base, code: null })).toEqual({ kind: 'making' });
    expect(compClaimCodeState({ ...base, pending: true, nowMs: code.expiresAtMs })).toEqual({ kind: 'making' });
  });

  it('says the request failed', () => {
    expect(compClaimCodeState({ ...base, code: null, failure: 'failed' })).toEqual({ kind: 'failed' });
  });

  it('says linked once the entry has an account, over any code or request', () => {
    expect(compClaimCodeState({ ...base, hasAccount: true })).toEqual({ kind: 'linked' });
    expect(compClaimCodeState({ ...base, hasAccount: true, pending: true })).toEqual({ kind: 'linked' });
    expect(compClaimCodeState({ ...base, code: null, failure: 'linked' })).toEqual({ kind: 'linked' });
  });
});
