/** Mutually exclusive beta-video choices, shared by search and playlist views. */
export const BETA_VIDEO_FILTER_VALUES = ['any', 'with_beta', 'without_beta', 'without_my_beta'] as const;

export type BetaVideoFilter = (typeof BETA_VIDEO_FILTER_VALUES)[number];

export type BetaVideoFilterInput = {
  betaVideoFilter?: BetaVideoFilter | null;
  /** Compatibility with installed clients and saved searches from before the menu. */
  onlyWithBetaVideos?: boolean | null;
};

export function isBetaVideoFilter(candidate: unknown): candidate is BetaVideoFilter {
  return BETA_VIDEO_FILTER_VALUES.some((mode) => mode === candidate);
}

/** An explicit choice, including Any, overrides the legacy toggle. */
export function resolveBetaVideoFilter(input: BetaVideoFilterInput): BetaVideoFilter {
  if (isBetaVideoFilter(input.betaVideoFilter)) {
    return input.betaVideoFilter;
  }
  return input.onlyWithBetaVideos ? 'with_beta' : 'any';
}

export function isBetaVideoFilterActive(input: BetaVideoFilterInput): boolean {
  return resolveBetaVideoFilter(input) !== 'any';
}
