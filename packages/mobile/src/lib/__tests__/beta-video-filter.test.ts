import { describe, expect, it } from 'vitest';
import type { TFunction } from 'i18next';
import { BETA_VIDEO_FILTER_VALUES } from '@boardsesh/shared-schema';
import { betaVideoFilterLabel, betaVideoFilterOptions, betaVideoFilterPatch } from '../beta-video-filter';
import { DEFAULT_FILTERS, statusForAuth } from '../climb-filter-types';

const t = ((key: string) => key) as unknown as TFunction<'climbs'>;

describe('beta video choices', () => {
  it('offers all four choices signed in and hides the personal choice signed out', () => {
    expect(betaVideoFilterOptions(true, t).map(({ key }) => key)).toEqual(BETA_VIDEO_FILTER_VALUES);
    expect(betaVideoFilterOptions(false, t).map(({ key }) => key)).toEqual(['any', 'with_beta', 'without_beta']);
  });

  it.each(BETA_VIDEO_FILTER_VALUES)('names and applies %s with the legacy flag cleared', (mode) => {
    expect(betaVideoFilterLabel(mode, t)).toBe(`mobile.filter.betaVideoFilter.${mode}`);
    expect(betaVideoFilterPatch(mode)).toEqual({
      betaVideoFilter: mode === 'any' ? undefined : mode,
      onlyWithBetaVideos: undefined,
    });
  });

  it('clears the personal choice on sign-out without reviving a legacy filter', () => {
    const filters = { ...DEFAULT_FILTERS, betaVideoFilter: 'without_my_beta' as const, onlyWithBetaVideos: true };
    expect(statusForAuth(filters, false)).toMatchObject({ betaVideoFilter: undefined, onlyWithBetaVideos: undefined });
    expect(statusForAuth(filters, true)).toBe(filters);
  });

  it.each(['with_beta', 'without_beta'] as const)('keeps the public choice %s on sign-out', (betaVideoFilter) => {
    const filters = { ...DEFAULT_FILTERS, betaVideoFilter };
    expect(statusForAuth(filters, false)).toBe(filters);
  });
});
