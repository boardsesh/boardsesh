// @vitest-environment jsdom
// The "Your points" reads (#8409): one history page per end-reach, a null page
// read as empty, and a refused cursor (BAD_USER_INPUT) restarting from page 1.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createElement, type ReactNode } from 'react';
import type { ContributionHistoryGroup, ContributionHistoryPage } from '@boardsesh/graphql/operations';

const request = vi.hoisted(() => vi.fn());
vi.mock('../../../lib/graphql/client', () => ({ getHttpClient: () => ({ request }) }));

const {
  CONTRIBUTION_HISTORY_PAGE_SIZE,
  fetchContributionHistoryPage,
  isRefusedCursorError,
  useContributionHistory,
  useContributionStanding,
} = await import('../use-contribution-points');

/** The shape graphql-request throws for a GraphQL error with an extension code. */
function graphqlError(code: string): Error {
  return Object.assign(new Error(code), { response: { errors: [{ message: code, extensions: { code } }] } });
}

function group(period: string): ContributionHistoryGroup {
  return {
    period,
    periodKind: 'day',
    kind: 'firstSends',
    climb: null,
    unreadableClimb: false,
    boardType: null,
    angle: null,
    count: 1,
    points: 4,
    revoked: false,
    revokeReason: null,
  };
}

function page(periods: string[], cursor: string | null): { myContributionHistory: ContributionHistoryPage } {
  return { myContributionHistory: { groups: periods.map(group), cursor, hasMore: cursor != null } };
}

let queryClient: QueryClient;

function wrapper({ children }: { children?: ReactNode }) {
  return createElement(QueryClientProvider, { client: queryClient }, children);
}

beforeEach(() => {
  queryClient = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity } } });
  request.mockReset();
});

afterEach(() => {
  cleanup();
  queryClient.clear();
});

describe('isRefusedCursorError', () => {
  it('is true only for BAD_USER_INPUT', () => {
    expect(isRefusedCursorError(graphqlError('BAD_USER_INPUT'))).toBe(true);
    expect(isRefusedCursorError(graphqlError('UNAUTHENTICATED'))).toBe(false);
    expect(isRefusedCursorError(new Error('Network request failed'))).toBe(false);
  });
});

describe('fetchContributionHistoryPage', () => {
  it('asks for one page after the cursor', async () => {
    request.mockResolvedValueOnce(page(['2026-12-18'], null));
    await fetchContributionHistoryPage('cursor-1');
    expect(request).toHaveBeenCalledWith(expect.anything(), {
      first: CONTRIBUTION_HISTORY_PAGE_SIZE,
      after: 'cursor-1',
    });
  });

  it('reads a null page (flag turned off) as an empty history', async () => {
    request.mockResolvedValueOnce({ myContributionHistory: null });
    await expect(fetchContributionHistoryPage(null)).resolves.toEqual({ groups: [], cursor: null, hasMore: false });
  });
});

describe('useContributionStanding', () => {
  it('does not read while signed out', () => {
    renderHook(() => useContributionStanding(undefined), { wrapper });
    expect(request).not.toHaveBeenCalled();
  });

  it('returns the standing, or null while the flag is off', async () => {
    request.mockResolvedValueOnce({ myContributionStanding: null });
    const { result } = renderHook(() => useContributionStanding('user-1'), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toBeNull();
  });
});

describe('useContributionHistory', () => {
  it('loads one page per end-reach and stops at the last page', async () => {
    request.mockResolvedValueOnce(page(['2026-12-18'], 'c1')).mockResolvedValueOnce(page(['2026-11-02'], null));
    const { result } = renderHook(() => useContributionHistory('user-1'), { wrapper });
    await waitFor(() => expect(result.current.groups).toHaveLength(1));

    act(() => result.current.loadMore());
    act(() => result.current.loadMore());
    await waitFor(() => expect(result.current.groups).toHaveLength(2));
    expect(request).toHaveBeenCalledTimes(2);
    expect(request.mock.calls[1]![1]).toEqual({ first: CONTRIBUTION_HISTORY_PAGE_SIZE, after: 'c1' });

    act(() => result.current.loadMore());
    expect(request).toHaveBeenCalledTimes(2);
  });

  it('restarts from page 1 when the server refuses the cursor, without retrying it', async () => {
    request
      .mockResolvedValueOnce(page(['2026-12-18'], 'stale'))
      .mockRejectedValueOnce(graphqlError('BAD_USER_INPUT'))
      .mockResolvedValueOnce(page(['2026-12-20', '2026-12-18'], 'fresh'));
    const { result } = renderHook(() => useContributionHistory('user-1'), { wrapper });
    await waitFor(() => expect(result.current.groups).toHaveLength(1));

    act(() => result.current.loadMore());
    await waitFor(() => expect(result.current.groups.map((row) => row.period)).toEqual(['2026-12-20', '2026-12-18']));
    expect(request).toHaveBeenCalledTimes(3);
    expect(request.mock.calls[2]![1]).toEqual({ first: CONTRIBUTION_HISTORY_PAGE_SIZE, after: null });
    expect(queryClient.getQueryData<{ pageParams: unknown[] }>(['contributionHistory', 'user-1'])?.pageParams).toEqual([
      null,
    ]);
  });

  it('does not restart when page 1 itself is refused', async () => {
    request.mockRejectedValue(graphqlError('BAD_USER_INPUT'));
    const { result } = renderHook(() => useContributionHistory('user-1'), { wrapper });
    await waitFor(() => expect(result.current.query.isError).toBe(true));
    // Give an effect-driven restart the chance to fire before counting.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(request).toHaveBeenCalledTimes(1);
  });
});
