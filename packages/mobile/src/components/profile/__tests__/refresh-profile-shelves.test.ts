// Pull to refresh on the Profile marks the shelves' own queries stale: the
// climber's benchmarks always, and the Points standing (#8409) only on your own
// Profile, under the key the shelf and the Your points screen share.
import { QueryClient } from '@tanstack/react-query';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../../../lib/graphql/client', () => ({ getHttpClient: () => ({ request: vi.fn() }) }));
vi.mock('../../../lib/profile-summary/use-profile-summary', () => ({ profileSummaryTimeZone: () => 'UTC' }));

import { contributionQueryKeys } from '../../contributions/use-contribution-points';
import { PROFILE_BENCHMARKS_QUERY_KEY } from '../../../lib/profile-benchmarks/use-profile-benchmarks';
import { invalidateProfileShelves } from '../refresh-profile-shelves';

const STANDING_KEY = ['contributionStanding', 'climber-1'] as const;
const OTHER_STANDING_KEY = ['contributionStanding', 'climber-2'] as const;
const BENCHMARKS_KEY = [PROFILE_BENCHMARKS_QUERY_KEY, 'climber-1', 'kilter'] as const;

function seededClient() {
  const queryClient = new QueryClient();
  for (const queryKey of [STANDING_KEY, OTHER_STANDING_KEY, BENCHMARKS_KEY]) {
    queryClient.setQueryData(queryKey, { seeded: true });
  }
  return queryClient;
}

const isStale = (queryClient: QueryClient, queryKey: readonly unknown[]) =>
  queryClient.getQueryState(queryKey)?.isInvalidated === true;

describe('invalidateProfileShelves', () => {
  it('reads the standing under the key the Points shelf uses', () => {
    expect(contributionQueryKeys.standing('climber-1')).toEqual(STANDING_KEY);
  });

  it('marks your own standing and benchmarks stale on your own Profile', async () => {
    const queryClient = seededClient();
    await invalidateProfileShelves(queryClient, 'climber-1', true);
    expect(isStale(queryClient, STANDING_KEY)).toBe(true);
    expect(isStale(queryClient, BENCHMARKS_KEY)).toBe(true);
    expect(isStale(queryClient, OTHER_STANDING_KEY)).toBe(false);
  });

  it("leaves your standing alone on another climber's profile", async () => {
    const queryClient = seededClient();
    await invalidateProfileShelves(queryClient, 'climber-1', false);
    expect(isStale(queryClient, BENCHMARKS_KEY)).toBe(true);
    expect(isStale(queryClient, STANDING_KEY)).toBe(false);
  });
});
