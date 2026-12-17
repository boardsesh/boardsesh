import type { TFunction } from 'i18next';
import { BETA_VIDEO_FILTER_VALUES, type BetaVideoFilter } from '@boardsesh/shared-schema';
import type { ClimbFilters } from './climb-filter-types';

/** One set of names for the sheet, quick filter, saved searches and tokens. */
export function betaVideoFilterLabel(mode: BetaVideoFilter, t: TFunction<'climbs'>): string {
  switch (mode) {
    case 'any':
      return t('mobile.filter.betaVideoFilter.any');
    case 'with_beta':
      return t('mobile.filter.betaVideoFilter.with_beta');
    case 'without_beta':
      return t('mobile.filter.betaVideoFilter.without_beta');
    case 'without_my_beta':
      return t('mobile.filter.betaVideoFilter.without_my_beta');
  }
}

export function betaVideoFilterOptions(isAuthenticated: boolean, t: TFunction<'climbs'>) {
  return BETA_VIDEO_FILTER_VALUES.filter((mode) => isAuthenticated || mode !== 'without_my_beta').map((mode) => ({
    key: mode,
    label: betaVideoFilterLabel(mode, t),
  }));
}

/** Every selection also clears the old boolean, so two modes cannot conflict. */
export function betaVideoFilterPatch(mode: BetaVideoFilter): Partial<ClimbFilters> {
  return { betaVideoFilter: mode === 'any' ? undefined : mode, onlyWithBetaVideos: undefined };
}
