import { QueryClient } from '@tanstack/react-query';
import { describe, expect, it } from 'vitest';
import { invalidateBetaClimbQueries } from '../invalidate-beta-climb-queries';

describe('beta contribution freshness', () => {
  it('invalidates search membership, count, playlists and this climb’s beta together', () => {
    const queryClient = new QueryClient();
    const affected = [
      ['betaLinks', 'kilter', 'climb-one'],
      ['searchClimbs', { betaVideoFilter: 'without_beta' }],
      ['infiniteSearchClimbs', { betaVideoFilter: 'without_my_beta' }],
      ['searchClimbsCount', { betaVideoFilter: 'without_beta' }],
      ['playlistClimbs', 'playlist-one', { betaVideoFilter: 'without_beta' }],
      ['smartPlaylist', 'LIKED_CLIMBS', { betaVideoFilter: 'without_my_beta' }],
      ['playlistSetters', 'playlist-one'],
    ];
    const unaffected = ['betaLinks', 'tension', 'another-climb'];
    for (const queryKey of [...affected, unaffected]) {
      queryClient.setQueryData(queryKey, { cached: true });
    }

    invalidateBetaClimbQueries(queryClient, 'kilter', 'climb-one');

    for (const queryKey of affected) {
      expect(queryClient.getQueryState(queryKey)?.isInvalidated).toBe(true);
    }
    expect(queryClient.getQueryState(unaffected)?.isInvalidated).toBe(false);
    queryClient.clear();
  });
});
