import { describe, expect, it } from 'vitest';
import type { ClimbSearchInput } from '@boardsesh/shared-schema';
import { isOfflineSearchSupported } from '../search-climbs-local';

const board: ClimbSearchInput = { boardName: 'kilter', layoutId: 1, sizeId: 5, setIds: '', angle: 40 };

describe('beta filters require the server', () => {
  it.each(['with_beta', 'without_beta', 'without_my_beta'] as const)('declines %s locally', (betaVideoFilter) => {
    expect(isOfflineSearchSupported({ ...board, betaVideoFilter })).toBe(false);
  });

  it('keeps explicit Any local even when it overrides the legacy flag', () => {
    expect(isOfflineSearchSupported({ ...board, betaVideoFilter: 'any', onlyWithBetaVideos: true })).toBe(true);
  });
});
