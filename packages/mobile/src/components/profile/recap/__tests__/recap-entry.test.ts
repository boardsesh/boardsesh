import { describe, expect, it } from 'vitest';
import { heroRecapEntryOf, recapEntryOf, type HeroRecapEntryInput } from '../recap-entry';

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

type YearRecapInput = HeroRecapEntryInput['summary']['yearRecap'];
const readyYear = { status: 'ready', year: 2026, sends: 174 } as unknown as YearRecapInput;
const thinYear: YearRecapInput = { status: 'belowThreshold', year: 2026, sends: 6 };

function hero(overrides: Partial<HeroRecapEntryInput> & { yearRecap?: YearRecapInput }) {
  const { yearRecap = null, ...rest } = overrides;
  return heroRecapEntryOf({
    summary: { recap: recap as never, yearRecap },
    perspective: 'self',
    stale: false,
    today: '2026-12-13',
    importBoard: null,
    ...rest,
  });
}

describe('heroRecapEntryOf', () => {
  it('plays the month for a month scope, as before', () => {
    expect(hero({})).toEqual({ kind: 'full', month: '2026-12' });
  });

  it('plays the year for a year scope with a recap, "so far" only before December', () => {
    expect(hero({ yearRecap: readyYear })).toEqual({ kind: 'year', year: 2026, soFar: false });
    expect(hero({ yearRecap: readyYear, today: '2026-03-15' })).toEqual({ kind: 'year', year: 2026, soFar: true });
    expect(hero({ yearRecap: readyYear, today: '2027-01-04' })).toEqual({ kind: 'year', year: 2026, soFar: false });
  });

  it('offers the logbook import for a thin year when there is one to offer', () => {
    expect(hero({ yearRecap: thinYear, importBoard: 'kilter' })).toEqual({
      kind: 'yearImport',
      year: 2026,
      boardType: 'kilter',
    });
  });

  it('falls back to the month for a thin year with nothing to import', () => {
    expect(hero({ yearRecap: thinYear })).toEqual({ kind: 'full', month: '2026-12' });
  });

  it("never offers a year on someone else's profile, or while stand-in numbers show", () => {
    expect(hero({ yearRecap: readyYear, perspective: 'other' })).toBeNull();
    expect(hero({ yearRecap: thinYear, importBoard: 'kilter', stale: true })).toBeNull();
  });
});
