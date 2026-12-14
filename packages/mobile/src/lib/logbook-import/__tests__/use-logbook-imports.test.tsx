// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createElement, type ReactNode } from 'react';
import type { LogbookArrival, LogbookImportStatus } from '@boardsesh/graphql/operations';
import { ARRIVAL_STORY } from '../../../dev/fixtures/logbook-arrival';

const mocks = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock('../../graphql/client', () => ({ getHttpClient: () => ({ request: mocks.request }) }));

const { LOGBOOK_IMPORTS_QUERY_KEY, logbookArrivalQueryKey, useLogbookImports, useMarkLogbookArrivalSeen } =
  await import('../use-logbook-imports');

let queryClient: QueryClient;

function wrapper({ children }: { children?: ReactNode }) {
  return createElement(QueryClientProvider, { client: queryClient }, children);
}

function cachedArrival(): LogbookArrival | null | undefined {
  return queryClient.getQueryData<LogbookArrival | null>(logbookArrivalQueryKey('kilter'));
}

beforeEach(() => {
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  mocks.request.mockReset();
});

afterEach(() => {
  cleanup();
  queryClient.clear();
});

describe('useMarkLogbookArrivalSeen', () => {
  it('marks the cached arrival seen before the server answers', async () => {
    queryClient.setQueryData(logbookArrivalQueryKey('kilter'), ARRIVAL_STORY);
    mocks.request.mockReturnValue(new Promise(() => undefined));
    const { result } = renderHook(() => useMarkLogbookArrivalSeen(), { wrapper });

    act(() => result.current('kilter'));

    await waitFor(() => expect(cachedArrival()?.seenAt).toEqual(expect.any(String)));
    expect(mocks.request).toHaveBeenCalledWith(expect.anything(), { boardType: 'kilter' });
  });

  it('marks the brand row in the import list too, and leaves other brands alone', async () => {
    const row = { boardType: 'kilter', state: 'DONE', ticksAdded: 9, startedAt: null, finishedAt: null };
    queryClient.setQueryData(LOGBOOK_IMPORTS_QUERY_KEY, [
      { ...row, arrivalSeenAt: null },
      { ...row, boardType: 'tension', arrivalSeenAt: null },
    ]);
    mocks.request.mockReturnValue(new Promise(() => undefined));
    const { result } = renderHook(() => useMarkLogbookArrivalSeen(), { wrapper });

    act(() => result.current('kilter'));

    await waitFor(() =>
      expect(queryClient.getQueryData<LogbookImportStatus[]>(LOGBOOK_IMPORTS_QUERY_KEY)?.[0]?.arrivalSeenAt).toEqual(
        expect.any(String),
      ),
    );
    expect(queryClient.getQueryData<LogbookImportStatus[]>(LOGBOOK_IMPORTS_QUERY_KEY)?.[1]?.arrivalSeenAt).toBeNull();
  });

  it('drops a read already in flight, so its older answer cannot bring the card back', async () => {
    const row = { boardType: 'kilter', state: 'DONE', ticksAdded: 9, startedAt: null, finishedAt: null };
    const unseen = [{ ...row, arrivalSeenAt: null }] as LogbookImportStatus[];
    queryClient.setQueryData(LOGBOOK_IMPORTS_QUERY_KEY, unseen);
    let answerOldRead: (rows: LogbookImportStatus[]) => void = () => undefined;
    const oldRead = queryClient.fetchQuery({
      queryKey: LOGBOOK_IMPORTS_QUERY_KEY,
      queryFn: () =>
        new Promise<LogbookImportStatus[]>((resolve) => {
          answerOldRead = resolve;
        }),
    });
    void oldRead.catch(() => undefined);
    mocks.request.mockReturnValue(new Promise(() => undefined));
    const { result } = renderHook(() => useMarkLogbookArrivalSeen(), { wrapper });

    act(() => result.current('kilter'));
    const kilterSeenAt = () =>
      queryClient.getQueryData<LogbookImportStatus[]>(LOGBOOK_IMPORTS_QUERY_KEY)?.[0]?.arrivalSeenAt;
    await waitFor(() => expect(kilterSeenAt()).toEqual(expect.any(String)));

    answerOldRead(unseen);
    await oldRead.catch(() => undefined);
    expect(kilterSeenAt()).toEqual(expect.any(String));
  });

  it('keeps an earlier seen time', async () => {
    const seenAt = '2026-12-01T00:00:00.000Z';
    queryClient.setQueryData(logbookArrivalQueryKey('kilter'), { ...ARRIVAL_STORY, seenAt });
    mocks.request.mockResolvedValue({ markLogbookArrivalSeen: true });
    const { result } = renderHook(() => useMarkLogbookArrivalSeen(), { wrapper });

    act(() => result.current('kilter'));

    await waitFor(() => expect(mocks.request).toHaveBeenCalled());
    expect(cachedArrival()?.seenAt).toBe(seenAt);
  });

  it('reads the arrival again when the write fails, so the card comes back', async () => {
    queryClient.setQueryData(logbookArrivalQueryKey('kilter'), ARRIVAL_STORY);
    mocks.request.mockRejectedValue(new Error('offline'));
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries');
    const { result } = renderHook(() => useMarkLogbookArrivalSeen(), { wrapper });

    act(() => result.current('kilter'));

    await waitFor(() => expect(invalidate).toHaveBeenCalledWith({ queryKey: logbookArrivalQueryKey('kilter') }));
  });
});

describe('useLogbookImports', () => {
  it('asks nothing while the feature is off', () => {
    const { result } = renderHook(() => useLogbookImports({ enabled: false }), { wrapper });
    expect(mocks.request).not.toHaveBeenCalled();
    expect(result.current.rows).toEqual([]);
  });

  it('returns the rows once read', async () => {
    const rows = [{ boardType: 'kilter', state: 'COPYING', ticksAdded: 0, startedAt: null, finishedAt: null }];
    mocks.request.mockResolvedValue({ logbookImports: rows });
    const { result } = renderHook(() => useLogbookImports({ enabled: true }), { wrapper });
    await waitFor(() => expect(result.current.rows).toEqual(rows));
  });
});
