import type { ProfileYearRecapResult } from '@boardsesh/profile-stats';
import { describe, expect, it } from 'vitest';
import {
  everyBoardYearScope,
  scopeShowsYear,
  thinYearImportBoard,
  withYearRecapCardDismissed,
  YEAR_RECAP_CARD_DISMISSED_LIMIT,
  yearRecapCardYear,
  yearRecapPromoOf,
} from '../year-recap-promo';

describe('yearRecapCardYear', () => {
  it('looks back on the current year in December and on the year before in January', () => {
    expect(yearRecapCardYear('2026-12-01')).toBe(2026);
    expect(yearRecapCardYear('2026-12-31')).toBe(2026);
    expect(yearRecapCardYear('2027-01-01')).toBe(2026);
    expect(yearRecapCardYear('2027-01-31')).toBe(2026);
  });

  it('shows nothing from February to November', () => {
    expect(yearRecapCardYear('2027-02-01')).toBeNull();
    expect(yearRecapCardYear('2026-11-30')).toBeNull();
    expect(yearRecapCardYear('2026-06-15')).toBeNull();
  });
});

describe('the year card scope', () => {
  it('asks for the current year the way the scope menu does, so the answer is shared', () => {
    expect(everyBoardYearScope(2026, 2026)).toEqual({
      period: 'year',
      month: null,
      year: null,
      boardType: null,
      layoutId: null,
    });
    expect(everyBoardYearScope(2026, 2027)).toMatchObject({ period: 'year', year: 2026 });
  });

  it('stands down when the Profile already shows that year, on any board', () => {
    const thisYear = everyBoardYearScope(2026, 2026);
    expect(scopeShowsYear(thisYear, 2026, 2026)).toBe(true);
    expect(scopeShowsYear({ ...thisYear, year: 2026, boardType: 'kilter', layoutId: 1 }, 2026, 2026)).toBe(true);
    expect(scopeShowsYear({ ...thisYear, year: 2025 }, 2026, 2026)).toBe(false);
    expect(scopeShowsYear({ ...thisYear, period: 'month', year: null }, 2026, 2026)).toBe(false);
    // January: the menu's "This year" is the new year, not the one the card looks back on.
    expect(scopeShowsYear(thisYear, 2026, 2027)).toBe(false);
  });
});

describe('withYearRecapCardDismissed', () => {
  it('remembers each account and year once, newest last', () => {
    const once = withYearRecapCardDismissed([], 'climber-1', 2026);
    expect(once).toEqual(['climber-1:2026']);
    expect(withYearRecapCardDismissed(once, 'climber-1', 2026)).toEqual(['climber-1:2026']);
    expect(withYearRecapCardDismissed(once, 'climber-2', 2026)).toEqual(['climber-1:2026', 'climber-2:2026']);
  });

  it('keeps only the newest records', () => {
    const many = Array.from({ length: YEAR_RECAP_CARD_DISMISSED_LIMIT }, (_, index) => `climber-${index}:2026`);
    const next = withYearRecapCardDismissed(many, 'climber-new', 2026);
    expect(next).toHaveLength(YEAR_RECAP_CARD_DISMISSED_LIMIT);
    expect(next.at(-1)).toBe('climber-new:2026');
    expect(next).not.toContain('climber-0:2026');
  });
});

describe('yearRecapPromoOf', () => {
  const ready = {
    status: 'ready',
    year: 2026,
    sends: 174,
    recap: { totals: { climbingDays: 52 } },
  } as unknown as ProfileYearRecapResult;
  const thin: ProfileYearRecapResult = { status: 'belowThreshold', year: 2026, sends: 6 };

  it('plays a year with a recap, with its sends and days', () => {
    expect(yearRecapPromoOf(ready, null)).toEqual({ kind: 'play', year: 2026, sends: 174, climbingDays: 52 });
  });

  it('offers the import for a thin year, and nothing when there is none to offer', () => {
    expect(yearRecapPromoOf(thin, 'kilter')).toEqual({ kind: 'import', year: 2026, sends: 6, boardType: 'kilter' });
    expect(yearRecapPromoOf({ ...thin, sends: 0 }, 'kilter')).toMatchObject({ kind: 'import', sends: 0 });
    expect(yearRecapPromoOf(thin, null)).toBeNull();
    expect(yearRecapPromoOf(null, 'kilter')).toBeNull();
  });
});

describe('thinYearImportBoard', () => {
  it('offers the board once the import list says nothing is copying', () => {
    expect(thinYearImportBoard('kilter', [])).toBe('kilter');
    expect(thinYearImportBoard('kilter', [{ state: 'DONE' }])).toBe('kilter');
  });

  it('shows nothing while an import is queued or copying, or the list has not answered', () => {
    expect(thinYearImportBoard('kilter', [{ state: 'QUEUED' }])).toBeNull();
    expect(thinYearImportBoard('kilter', [{ state: 'COPYING' }])).toBeNull();
    expect(thinYearImportBoard('kilter', undefined)).toBeNull();
    expect(thinYearImportBoard(null, [])).toBeNull();
  });
});
