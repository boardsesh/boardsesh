import { isBetaVideoFilter, type BetaVideoFilter, type BetaVideoFilterInput } from '@boardsesh/shared-schema';

/** Keep new mode selections and legacy beta-only links mutually exclusive. */
export function betaVideoFilterToUrlParams(input: BetaVideoFilterInput): Record<string, string> {
  if (isBetaVideoFilter(input.betaVideoFilter)) {
    return input.betaVideoFilter === 'any' ? {} : { betaVideoFilter: input.betaVideoFilter };
  }
  return input.onlyWithBetaVideos ? { onlyWithBetaVideos: 'true' } : {};
}

export function betaVideoFilterFromUrlParam(candidate: unknown): { betaVideoFilter?: BetaVideoFilter } {
  return isBetaVideoFilter(candidate) ? { betaVideoFilter: candidate } : {};
}
