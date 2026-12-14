import { describe, expect, it } from 'vitest';
import { recapEntryOf } from '../recap-entry';

type RecapInput = NonNullable<Parameters<typeof recapEntryOf>[0]>;
const recap = { kind: 'full', month: '2026-12', totals: { sends: 14 } } as unknown as RecapInput;

describe('recapEntryOf', () => {
  it('offers the recap on your own profile', () => {
    expect(recapEntryOf(recap, 'self')).toEqual({ kind: 'full', month: '2026-12' });
  });

  it("hides it on another climber's profile", () => {
    expect(recapEntryOf(recap, 'other')).toBeNull();
  });

  it("hides it while another scope's numbers stand in: the link would name the wrong recap", () => {
    expect(recapEntryOf(recap, 'self', { stale: true })).toBeNull();
    expect(recapEntryOf(recap, 'self', { stale: false })).toEqual({ kind: 'full', month: '2026-12' });
  });

  it('hides it when there is no recap, or nothing in it', () => {
    expect(recapEntryOf(null, 'self')).toBeNull();
    expect(recapEntryOf({ ...recap, totals: { ...recap.totals, sends: 0 } }, 'self')).toBeNull();
  });
});
