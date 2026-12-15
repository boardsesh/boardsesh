import { useCallback } from 'react';
import { resolveBetaVideoFilter, type BetaVideoFilter } from '@boardsesh/shared-schema';
import type { ClimbFilters } from '../lib/climb-filter-types';
import { betaVideoFilterPatch } from '../lib/beta-video-filter';

/** Keeps the quick-filter selection and its canonical state writes together. */
export function useBetaVideoFilter(filters: ClimbFilters, patchFilters: (patch: Partial<ClimbFilters>) => void) {
  const onChange = useCallback((mode: BetaVideoFilter) => patchFilters(betaVideoFilterPatch(mode)), [patchFilters]);
  return [resolveBetaVideoFilter(filters), onChange] as const;
}
