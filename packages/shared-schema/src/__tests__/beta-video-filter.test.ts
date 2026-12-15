import { describe, expect, it } from 'vitest';
import { isBetaVideoFilter, isBetaVideoFilterActive, resolveBetaVideoFilter } from '../beta-video-filter';

describe('beta video filter compatibility', () => {
  it('keeps legacy searches and the default working', () => {
    expect(resolveBetaVideoFilter({})).toBe('any');
    expect(resolveBetaVideoFilter({ onlyWithBetaVideos: true })).toBe('with_beta');
    expect(resolveBetaVideoFilter({ onlyWithBetaVideos: false })).toBe('any');
  });

  it('lets an explicit selection override a stale toggle, including Any', () => {
    expect(resolveBetaVideoFilter({ betaVideoFilter: 'any', onlyWithBetaVideos: true })).toBe('any');
    expect(resolveBetaVideoFilter({ betaVideoFilter: 'without_beta', onlyWithBetaVideos: true })).toBe('without_beta');
    expect(isBetaVideoFilterActive({ betaVideoFilter: 'any', onlyWithBetaVideos: true })).toBe(false);
  });

  it('rejects unknown stored menu selections', () => {
    expect(isBetaVideoFilter('without_my_beta')).toBe(true);
    expect(isBetaVideoFilter('unknown')).toBe(false);
    expect(isBetaVideoFilter(null)).toBe(false);
  });
});
