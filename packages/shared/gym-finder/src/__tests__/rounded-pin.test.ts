import { describe, expect, it } from 'vitest';
import { hasRoundedPin, listingHasRoundedPin } from '../finder-gym';

describe('hasRoundedPin: the one pin rule the snapshot encoder and the app share', () => {
  it("rounds a person's listing that nobody runs and no address places", () => {
    expect(hasRoundedPin({ personListed: true, runByGym: false, address: 'Islington, London' })).toBe(true);
    expect(hasRoundedPin({ personListed: true, runByGym: false, address: null })).toBe(true);
  });

  it('keeps a staff-run, addressed or Boardsesh-listed pin exact', () => {
    expect(hasRoundedPin({ personListed: true, runByGym: true, address: null })).toBe(false);
    expect(hasRoundedPin({ personListed: true, runByGym: false, address: '12 Upper Street' })).toBe(false);
    expect(hasRoundedPin({ personListed: false, runByGym: false, address: null })).toBe(false);
  });

  it('reads a listing state the same way, and an unknown one as a person listing', () => {
    expect(listingHasRoundedPin('CLIMBER_LISTED', 'London')).toBe(true);
    expect(listingHasRoundedPin('RUN_BY_GYM', 'London')).toBe(false);
    expect(listingHasRoundedPin('UNCLAIMED', 'London')).toBe(false);
    expect(listingHasRoundedPin(null, 'London')).toBe(true);
    expect(listingHasRoundedPin(undefined, undefined)).toBe(true);
  });
});
