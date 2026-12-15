import { buildProfileSummary, type ProfileSummaryScopeInput, type ProfileTickFact } from '@boardsesh/profile-stats';
import { describe, expect, it } from 'vitest';
import {
  establishedFacts,
  PROFILE_STORY_NOW,
  PROFILE_STORY_TODAY,
  shortMonthFacts,
  typicalFacts,
} from '../../../../dev/fixtures/profile-summary-facts';
import { heroRecapEntryOf, recapEntryOf, recapLinkLabel, type HeroRecapEntryInput } from '../recap-entry';
import { recapTitle, type RecapFormat } from '../recap-page-text';

type RecapInput = NonNullable<Parameters<typeof recapEntryOf>[0]>;
const recap = { kind: 'full', month: '2026-12', totals: { sends: 14 } } as unknown as RecapInput;
const DECEMBER = { kind: 'month', month: '2026-12' } as const;

describe('recapEntryOf', () => {
  it('offers the recap on your own profile', () => {
    expect(recapEntryOf(recap, 'self')).toEqual(DECEMBER);
  });

  it('offers a short month as that month, from one send', () => {
    const november = { kind: 'soFar', month: '2026-11', totals: { sends: 1 } } as unknown as RecapInput;
    expect(recapEntryOf(november, 'self')).toEqual({ kind: 'month', month: '2026-11' });
  });

  it("hides it on another climber's profile", () => {
    expect(recapEntryOf(recap, 'other')).toBeNull();
  });

  it("hides it while another scope's numbers stand in: the link would name the wrong recap", () => {
    expect(recapEntryOf(recap, 'self', { stale: true })).toBeNull();
    expect(recapEntryOf(recap, 'self', { stale: false })).toEqual(DECEMBER);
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
    expect(hero({})).toEqual(DECEMBER);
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
    expect(hero({ yearRecap: thinYear })).toEqual(DECEMBER);
  });

  it("never offers a year on someone else's profile, or while stand-in numbers show", () => {
    expect(hero({ yearRecap: readyYear, perspective: 'other' })).toBeNull();
    expect(hero({ yearRecap: thinYear, importBoard: 'kilter', stale: true })).toBeNull();
  });
});

describe('the hero link and the player title, from real summaries', () => {
  const t = ((key: string, options?: Record<string, unknown>) =>
    options ? `${key} ${JSON.stringify(options)}` : key) as RecapFormat['t'];
  const format = { t, monthName: (month: string) => `month:${month}` } as unknown as RecapFormat;

  /** The link and title on 13 December for `scope`, read the way the Profile reads it. */
  function wordsOf(facts: ProfileTickFact[], scope: ProfileSummaryScopeInput) {
    const summary = buildProfileSummary({ facts, scope, timeZone: 'UTC', now: PROFILE_STORY_NOW, perspective: 'self' });
    const entry = heroRecapEntryOf({
      summary,
      perspective: 'self',
      stale: false,
      today: PROFILE_STORY_TODAY,
      importBoard: null,
    });
    return {
      kind: summary.recap?.kind,
      link: entry ? recapLinkLabel(entry, t, format.monthName) : null,
      title: summary.recap ? recapTitle(summary.recap.month, format) : null,
    };
  }

  it.each([
    ['a short finished month', typicalFacts(), '2026-11', 'soFar'],
    ['a short month still running', shortMonthFacts(), '2026-12', 'soFar'],
    ['a full month', establishedFacts(), '2026-12', 'full'],
  ] as const)('names %s, never "so far"', (_label, facts, month, kind) => {
    expect(wordsOf([...facts], { period: 'month', month })).toEqual({
      kind,
      link: `mobile.profileSummary.recap.playMonth {"month":"month:${month}"}`,
      title: `mobile.profileSummary.recap.titleMonth {"month":"month:${month}"}`,
    });
  });

  it('offers no link for a month with no sends', () => {
    expect(wordsOf(typicalFacts(), { period: 'month', month: '2026-12' })).toEqual({
      kind: undefined,
      link: null,
      title: null,
    });
  });

  it('keeps "so far" for a year still running before December', () => {
    expect(recapLinkLabel({ kind: 'year', year: 2026, soFar: true }, t, format.monthName)).toBe(
      'mobile.profileSummary.yearRecap.playYearSoFar {"year":2026}',
    );
  });
});
