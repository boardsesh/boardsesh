import { describe, expect, it } from 'vitest';
import { recapRouteGate, recapYearParam, type RecapRouteGateInput } from '../recap-route-gate';

const OPEN: RecapRouteGateInput = {
  flagsResolved: true,
  enabled: true,
  authLoading: false,
  authenticated: true,
  linkUserId: null,
  ownUserId: 'me',
};

describe('recapYearParam', () => {
  it('reads no year as the month recap', () => {
    expect(recapYearParam(null, 2026)).toBeNull();
  });

  it('takes four digits from 2000 to the current year', () => {
    expect(recapYearParam('2026', 2026)).toBe(2026);
    expect(recapYearParam('2000', 2026)).toBe(2000);
  });

  it('refuses anything else: a later year, an earlier one, or not a year at all', () => {
    expect(recapYearParam('2027', 2026)).toBe('invalid');
    expect(recapYearParam('1999', 2026)).toBe('invalid');
    expect(recapYearParam('26', 2026)).toBe('invalid');
    expect(recapYearParam('2026.5', 2026)).toBe('invalid');
    expect(recapYearParam(' 2026', 2026)).toBe('invalid');
    // A repeated param joins into this (`singleParam`).
    expect(recapYearParam('2025,2026', 2026)).toBe('invalid');
  });
});

describe('recapRouteGate with a year', () => {
  it('plays a year it can cover', () => {
    expect(recapRouteGate({ ...OPEN, year: 2026 })).toBe('open');
  });

  it('closes on a year it cannot, before waiting on anything else', () => {
    expect(recapRouteGate({ ...OPEN, year: 'invalid' })).toBe('close');
    expect(recapRouteGate({ ...OPEN, year: 'invalid', authLoading: true })).toBe('close');
  });

  it('closes with the flag off, whatever the year', () => {
    expect(recapRouteGate({ ...OPEN, enabled: false, year: 2026 })).toBe('close');
  });
});
