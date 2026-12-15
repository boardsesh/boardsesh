import { describe, it, expect } from 'vitest';
import { countActiveFilters, countActiveFiltersBeyondGrade, isGradeFilterActive } from '../active-filter-count';
import { DEFAULT_CLIMB_FILTER_STATE } from '../filter-state';

describe('isGradeFilterActive', () => {
  it('is false for the default state', () => {
    expect(isGradeFilterActive(DEFAULT_CLIMB_FILTER_STATE)).toBe(false);
  });

  it('is true when either grade endpoint is set', () => {
    expect(isGradeFilterActive({ ...DEFAULT_CLIMB_FILTER_STATE, minGrade: 10 })).toBe(true);
    expect(isGradeFilterActive({ ...DEFAULT_CLIMB_FILTER_STATE, maxGrade: 20 })).toBe(true);
  });
});

describe('countActiveFilters', () => {
  it('counts each beta choice once and lets Any override the legacy flag', () => {
    for (const betaVideoFilter of ['with_beta', 'without_beta', 'without_my_beta'] as const) {
      const filters = { ...DEFAULT_CLIMB_FILTER_STATE, betaVideoFilter, onlyWithBetaVideos: true };
      expect(countActiveFilters(filters)).toBe(1);
    }
    expect(
      countActiveFilters({ ...DEFAULT_CLIMB_FILTER_STATE, betaVideoFilter: 'any', onlyWithBetaVideos: true }),
    ).toBe(0);
  });

  it('is 0 for the default state with no grade', () => {
    expect(countActiveFilters(DEFAULT_CLIMB_FILTER_STATE)).toBe(0);
  });

  it('counts an active grade bound as exactly one (single, min-only, max-only, range)', () => {
    expect(countActiveFilters({ ...DEFAULT_CLIMB_FILTER_STATE, minGrade: 10 })).toBe(1);
    expect(countActiveFilters({ ...DEFAULT_CLIMB_FILTER_STATE, maxGrade: 20 })).toBe(1);
    expect(countActiveFilters({ ...DEFAULT_CLIMB_FILTER_STATE, minGrade: 10, maxGrade: 20 })).toBe(1);
  });

  it('adds grade on top of beyond-grade filters', () => {
    const filters = { ...DEFAULT_CLIMB_FILTER_STATE, minGrade: 10, minAscents: 5 };
    expect(countActiveFiltersBeyondGrade(filters)).toBe(1);
    expect(countActiveFilters(filters)).toBe(2);
  });

  it('equals the beyond-grade count when no grade is set', () => {
    const filters = { ...DEFAULT_CLIMB_FILTER_STATE, onlyTallClimbs: true };
    expect(countActiveFilters(filters)).toBe(countActiveFiltersBeyondGrade(filters));
  });

  it('counts the liked-climbs filter as one filter', () => {
    const filters = { ...DEFAULT_CLIMB_FILTER_STATE, onlyFavorited: true };
    expect(countActiveFiltersBeyondGrade(filters)).toBe(1);
    expect(countActiveFilters(filters)).toBe(1);
  });

  it('counts the other-angles switch as one filter', () => {
    const filters = { ...DEFAULT_CLIMB_FILTER_STATE, includeOtherAngles: true };
    expect(countActiveFiltersBeyondGrade(filters)).toBe(1);
    expect(countActiveFilters({ ...filters, minGrade: 10 })).toBe(2);
  });

  it('includes board filters alongside grade', () => {
    const filters = { ...DEFAULT_CLIMB_FILTER_STATE, minGrade: 10 };
    expect(countActiveFilters(filters, { onlyBenchmarks: true })).toBe(2);
  });
});
