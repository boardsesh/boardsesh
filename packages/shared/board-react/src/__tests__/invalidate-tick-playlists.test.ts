import { QueryClient } from '@tanstack/react-query';
import { describe, expect, it } from 'vitest';
import { invalidateTickPlaylists } from '../invalidate-tick-playlists';
import { invalidateTickDependents } from '../use-mutate-tick';

function staleTypesAfter(invalidate: (queryClient: QueryClient) => void): string[] {
  const queryClient = new QueryClient();
  const types = ['PROJECTS', 'CLIMB_LATER', 'LIKED_CLIMBS'];
  for (const type of types) {
    queryClient.setQueryData(['smartPlaylist', type, 'u'], {});
  }
  invalidate(queryClient);
  return types.filter((type) => queryClient.getQueryState(['smartPlaylist', type, 'u'])?.isInvalidated);
}

describe('the smart lists a tick refreshes', () => {
  it('includes Climb later when a send is logged (#6002)', () => {
    expect(staleTypesAfter(invalidateTickPlaylists)).toEqual(['PROJECTS', 'CLIMB_LATER']);
  });

  it('includes Climb later when a send is edited or deleted', () => {
    expect(staleTypesAfter(invalidateTickDependents)).toEqual(['PROJECTS', 'CLIMB_LATER']);
  });
});
