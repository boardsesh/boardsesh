import { describe, expect, it } from 'vitest';
import { buildCompClaimLink, COMP_CLAIM_ROUTE, readCompClaimLifetimeMs, readCompClaimToken } from '../comp-claim-link';

/** A code shaped like the backend's: base64url(JSON payload) + '.' + signature. */
function claimCode(payload: Record<string, unknown>, signature = 'c2lnbmF0dXJl'): string {
  return `${Buffer.from(JSON.stringify(payload)).toString('base64url')}.${signature}`;
}

const PAYLOAD = {
  purpose: 'comp-entry-claim',
  entrantUuid: 'story-entrant-2',
  nonce: 'n0nce',
  iat: 1_800_000_000,
  exp: 1_800_000_900,
};

describe('buildCompClaimLink', () => {
  it('opens the claim route with the code and, when known, the comp', () => {
    expect(COMP_CLAIM_ROUTE).toBe('/comps/claim');
    expect(buildCompClaimLink('abc.def')).toBe('com.boardsesh.app://comps/claim?token=abc.def');
    expect(buildCompClaimLink('abc.def', 'comp-1')).toBe('com.boardsesh.app://comps/claim?token=abc.def&comp=comp-1');
    expect(buildCompClaimLink('abc.def', null)).toBe('com.boardsesh.app://comps/claim?token=abc.def');
  });

  it('keeps a code with URL-unsafe characters intact', () => {
    const link = buildCompClaimLink('a+b/c=.sig');
    expect(new URL(link).searchParams.get('token')).toBe('a+b/c=.sig');
  });
});

describe('readCompClaimToken', () => {
  it('reads the entry and expiry the code carries', () => {
    expect(readCompClaimToken(claimCode(PAYLOAD))).toEqual({
      entrantUuid: 'story-entrant-2',
      expiresAtMs: 1_800_000_900_000,
    });
  });

  it('reads names outside ASCII in the payload', () => {
    expect(readCompClaimToken(claimCode({ ...PAYLOAD, entrantUuid: 'Lucía-ü' }))?.entrantUuid).toBe('Lucía-ü');
  });

  it.each([
    ['empty', ''],
    ['no signature', Buffer.from(JSON.stringify(PAYLOAD)).toString('base64url')],
    ['three parts', `${claimCode(PAYLOAD)}.extra`],
    ['not base64url', 'not*base64.sig'],
    ['not JSON', `${Buffer.from('hello').toString('base64url')}.sig`],
    ['no entrant', claimCode({ ...PAYLOAD, entrantUuid: undefined })],
    ['expiry as text', claimCode({ ...PAYLOAD, exp: 'soon' })],
  ])('is null for %s', (_label, token) => {
    expect(readCompClaimToken(token)).toBeNull();
  });
});

describe('readCompClaimLifetimeMs', () => {
  it('reads how long the code lasts from its own two times', () => {
    expect(readCompClaimLifetimeMs(claimCode(PAYLOAD))).toBe(900_000);
  });

  it.each([
    ['not a code', 'nope'],
    ['no issue time', claimCode({ ...PAYLOAD, iat: undefined })],
    ['no expiry', claimCode({ ...PAYLOAD, exp: undefined })],
    ['expiry before issue', claimCode({ ...PAYLOAD, exp: PAYLOAD.iat - 1 })],
  ])('is null for %s', (_label, token) => {
    expect(readCompClaimLifetimeMs(token)).toBeNull();
  });
});
