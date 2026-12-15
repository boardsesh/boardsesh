import { describe, expect, it } from 'vite-plus/test';
import { DEFAULT_SEARCH_PARAMS, searchParamsToUrlParams, urlParamsToSearchParams } from '../url-utils';

describe('beta video search URLs', () => {
  it('should serialize beta videos filter only when enabled', () => {
    const enabledResult = searchParamsToUrlParams({
      ...DEFAULT_SEARCH_PARAMS,
      onlyWithBetaVideos: true,
    });
    expect(enabledResult.get('onlyWithBetaVideos')).toBe('true');

    const defaultResult = searchParamsToUrlParams({
      ...DEFAULT_SEARCH_PARAMS,
      onlyWithBetaVideos: false,
    });
    expect(defaultResult.has('onlyWithBetaVideos')).toBe(false);
  });

  it('roundtrips missing-beta choices and clears the legacy toggle with Any', () => {
    const serialized = searchParamsToUrlParams({
      ...DEFAULT_SEARCH_PARAMS,
      onlyWithBetaVideos: true,
      betaVideoFilter: 'without_my_beta',
    });
    expect(serialized.get('betaVideoFilter')).toBe('without_my_beta');
    expect(serialized.has('onlyWithBetaVideos')).toBe(false);
    expect(urlParamsToSearchParams(serialized).betaVideoFilter).toBe('without_my_beta');
    const cleared = searchParamsToUrlParams({
      ...DEFAULT_SEARCH_PARAMS,
      onlyWithBetaVideos: true,
      betaVideoFilter: 'any',
    });
    expect(cleared.has('betaVideoFilter')).toBe(false);
    expect(cleared.has('onlyWithBetaVideos')).toBe(false);
  });

  it('should parse beta videos filter from URL params', () => {
    const result = urlParamsToSearchParams(new URLSearchParams({ onlyWithBetaVideos: 'true' }));

    expect(result.onlyWithBetaVideos).toBe(true);
  });
});
