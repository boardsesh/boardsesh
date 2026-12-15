import { describe, expect, it } from 'vite-plus/test';
import { getListPageCacheTTL } from '../list-page-cache';

const sp = (params: Record<string, string>) => new URLSearchParams(params);

describe('beta video list cache privacy', () => {
  it('does not cache active beta modes, including legacy links', () => {
    const pathname = '/kilter/1/1/1/40/list';
    for (const betaVideoFilter of ['with_beta', 'without_beta', 'without_my_beta']) {
      expect(getListPageCacheTTL(pathname, sp({ betaVideoFilter }))).toBeNull();
    }
    expect(getListPageCacheTTL(pathname, sp({ onlyWithBetaVideos: 'true' }))).toBeNull();
    expect(getListPageCacheTTL(pathname, sp({ betaVideoFilter: 'any', onlyWithBetaVideos: 'true' }))).not.toBeNull();
  });
});
