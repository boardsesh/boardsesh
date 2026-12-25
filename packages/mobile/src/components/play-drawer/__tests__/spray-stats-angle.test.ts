import { describe, expect, it } from 'vitest';
import { statsAreFromAnotherSprayAngle } from '../spray-stats-angle';

describe('statsAreFromAnotherSprayAngle', () => {
  it('is true only for a spray climb whose numbers name another angle', () => {
    expect(statsAreFromAnotherSprayAngle('spray', { statsAngle: 30 }, 40)).toBe(true);
    expect(statsAreFromAnotherSprayAngle('spray', { statsAngle: 40 }, 40)).toBe(false);
    expect(statsAreFromAnotherSprayAngle('spray', { statsAngle: null }, 40)).toBe(false);
    expect(statsAreFromAnotherSprayAngle('spray', null, 40)).toBe(false);
    expect(statsAreFromAnotherSprayAngle('kilter', { statsAngle: 30 }, 40)).toBe(false);
  });
});
