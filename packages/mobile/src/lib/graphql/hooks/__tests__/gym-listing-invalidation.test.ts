import { describe, it, expect, vi } from 'vitest';
import type { QueryClient } from '@tanstack/react-query';
import { invalidateGymListingQueries } from '../gym-listing-invalidation';

const GYM_UUID = '11111111-2222-3333-4444-555555555555';

/** A client whose `['gym', uuid]` refetch finishes when the test says so; every other refetch never does. */
function clientWithPendingRefetches() {
  let finishGym: () => void = () => {};
  const invalidateQueries = vi.fn(({ queryKey }: { queryKey: readonly unknown[] }) =>
    queryKey[0] === 'gym'
      ? new Promise<void>((resolve) => {
          finishGym = resolve;
        })
      : new Promise<void>(() => {}),
  );
  return {
    queryClient: { invalidateQueries } as unknown as QueryClient,
    invalidateQueries,
    finishGym: () => finishGym(),
  };
}

describe('invalidateGymListingQueries', () => {
  it('refreshes the gym, every gym finder list and every listing read that shows it', () => {
    const { queryClient, invalidateQueries } = clientWithPendingRefetches();
    void invalidateGymListingQueries(queryClient, GYM_UUID);
    expect(invalidateQueries.mock.calls.map(([filters]) => filters.queryKey)).toEqual([
      ['gym', GYM_UUID],
      ['gymFinderGyms'],
      ['gymFinderNameMatches'],
      ['nearbyGyms'],
      ['gymBySlug'],
      ['nearbyBoards'],
      ['myBoards'],
      ['myGyms'],
    ]);
  });

  it("resolves once the gym's own read is back, without waiting on the finder's lists", async () => {
    const { queryClient, finishGym } = clientWithPendingRefetches();
    let settled = false;
    const refreshed = invalidateGymListingQueries(queryClient, GYM_UUID).then(() => {
      settled = true;
    });
    await Promise.resolve();
    expect(settled).toBe(false);
    finishGym();
    await refreshed;
    expect(settled).toBe(true);
  });
});
