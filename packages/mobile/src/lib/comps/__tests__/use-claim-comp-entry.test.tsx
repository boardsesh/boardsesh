// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { MyCompEntry } from '@boardsesh/graphql/operations';
import { STORY_MY_ENTRY } from '../../../dev/fixtures/comp-live';
import { myCompEntriesQueryKey } from '../comp-query-keys';

// Claiming an entry from a claim code (slice 7 of #8916): the entry must never
// stand in for the climber's whole list of entries in this comp.

const requestMock = vi.hoisted(() => vi.fn());
vi.mock('../../graphql/client', () => ({ getHttpClient: () => ({ request: requestMock }) }));

import { useClaimCompEntry } from '../use-my-comp-entries';

const KEY = myCompEntriesQueryKey(STORY_MY_ENTRY.compUuid);
const CLAIMED: MyCompEntry = { ...STORY_MY_ENTRY, categoryUuid: 'category-youth', entrantUuid: 'entrant-claimed' };

function setup() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const invalidate = vi.spyOn(queryClient, 'invalidateQueries');
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
  const { result } = renderHook(() => useClaimCompEntry(), { wrapper });
  return { queryClient, invalidate, result };
}

beforeEach(() => {
  requestMock.mockReset();
  requestMock.mockResolvedValue({ claimCompEntry: CLAIMED });
});

describe('useClaimCompEntry', () => {
  it('leaves an unread list empty and reads it again, so the claim never hides other entries', async () => {
    const { queryClient, invalidate, result } = setup();
    await act(() => result.current.mutateAsync('claim-token'));
    expect(queryClient.getQueryData(KEY)).toBeUndefined();
    expect(invalidate).toHaveBeenCalledWith({ queryKey: KEY });
  });

  it('folds the claim into a list already read, replacing that category, and reads it again', async () => {
    const { queryClient, invalidate, result } = setup();
    const stale: MyCompEntry = { ...STORY_MY_ENTRY, categoryUuid: CLAIMED.categoryUuid, entrantUuid: 'old' };
    queryClient.setQueryData<MyCompEntry[]>(KEY, [STORY_MY_ENTRY, stale]);
    await act(() => result.current.mutateAsync('claim-token'));
    expect(queryClient.getQueryData(KEY)).toEqual([STORY_MY_ENTRY, CLAIMED]);
    expect(invalidate).toHaveBeenCalledWith({ queryKey: KEY });
  });
});
