// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createElement, type ReactNode } from 'react';
import { renderHook, waitFor } from '@testing-library/react';
import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';

vi.mock('react-native-mmkv', () => ({
  createMMKV: () => {
    throw new Error('no native storage in tests');
  },
}));
vi.mock('../../env', () => ({ BACKEND_URL: 'https://backend.test' }));
vi.mock('../../../providers/auth-provider', () => ({ useAuth: () => ({ isAuthenticated: false }) }));
vi.mock('../../graphql/hooks', () => ({ useMyGyms: () => ({ data: undefined }) }));

import { fetchGymSnapshot, GymSnapshotTimeoutError } from '../fetch-gym-snapshot';
import { setGymSnapshotStorageForTests, writeStoredGymSnapshot } from '../snapshot-store';
import { useGymSnapshot } from '../use-gym-snapshot';
import { memoryStorage, SNAPSHOT_FILE } from './snapshot-test-kit';

// §6 row 4 of the verdict: an error or no signal must never read as "no gyms".
// Without a copy the hook says `failed` or `pending` with a null snapshot, which
// the screen turns into its error, offline or fallback state. With a copy, a
// failed refresh keeps showing it.

function wrapper() {
  const client = new QueryClient({ defaultOptions: { queries: { retryDelay: 0 } } });
  return function Wrapper({ children }: { children: ReactNode }) {
    return createElement(QueryClientProvider, { client }, children);
  };
}

function answer(status: number, body = SNAPSHOT_FILE) {
  return vi.fn(async () => new Response(status === 304 ? null : body, { status, headers: { etag: 'W/"a"' } }));
}

describe('useGymSnapshot', () => {
  beforeEach(() => {
    setGymSnapshotStorageForTests(memoryStorage());
    onlineManager.setOnline(true);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    onlineManager.setOnline(true);
  });

  it('is pending, then ready with the file', async () => {
    vi.stubGlobal('fetch', answer(200));
    const { result } = renderHook(() => useGymSnapshot(), { wrapper: wrapper() });
    expect(result.current.status).toBe('pending');
    expect(result.current.snapshot).toBeNull();
    await waitFor(() => expect(result.current.status).toBe('ready'));
    expect(result.current.snapshot?.gyms.map((gym) => gym.slug)).toEqual(['eustonwall']);
  });

  it('fails at once on a 404, with no snapshot rather than an empty one', async () => {
    const fetchMock = answer(404, '');
    vi.stubGlobal('fetch', fetchMock);
    const { result } = renderHook(() => useGymSnapshot(), { wrapper: wrapper() });
    await waitFor(() => expect(result.current.status).toBe('failed'));
    expect(result.current.snapshot).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('retries a 503 twice, then fails without a snapshot', async () => {
    const fetchMock = answer(503, '');
    vi.stubGlobal('fetch', fetchMock);
    const { result } = renderHook(() => useGymSnapshot(), { wrapper: wrapper() });
    await waitFor(() => expect(result.current.status).toBe('failed'));
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(result.current.snapshot).toBeNull();
  });

  it('keeps showing the stored copy when a refresh fails', async () => {
    writeStoredGymSnapshot({ text: SNAPSHOT_FILE, etag: 'W/"a"', fetchedAt: 0 });
    vi.stubGlobal('fetch', answer(503, ''));
    const { result } = renderHook(() => useGymSnapshot(), { wrapper: wrapper() });
    expect(result.current.status).toBe('ready');
    expect(result.current.snapshot?.gyms).toHaveLength(1);
    await waitFor(() => expect(result.current.refreshFailed).toBe(true));
    expect(result.current.status).toBe('ready');
    expect(result.current.snapshot?.gyms).toHaveLength(1);
  });

  it('waits for the network offline instead of showing an empty map', async () => {
    onlineManager.setOnline(false);
    const fetchMock = answer(200);
    vi.stubGlobal('fetch', fetchMock);
    const { result } = renderHook(() => useGymSnapshot(), { wrapper: wrapper() });
    await waitFor(() => expect(result.current.waitingForNetwork).toBe(true));
    expect(result.current.status).toBe('pending');
    expect(result.current.snapshot).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('fetchGymSnapshot timeout', () => {
  function hanging() {
    return vi.fn(
      (_url: RequestInfo | URL, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
        }),
    );
  }

  it('turns a request that hangs into a timeout error', async () => {
    await expect(fetchGymSnapshot({ etag: null, fetchImpl: hanging(), timeoutMs: 5 })).rejects.toBeInstanceOf(
      GymSnapshotTimeoutError,
    );
  });

  it('leaves a cancel from the caller as a cancel', async () => {
    const controller = new AbortController();
    const request = fetchGymSnapshot({
      etag: null,
      fetchImpl: hanging(),
      signal: controller.signal,
      timeoutMs: 60_000,
    });
    controller.abort();
    await expect(request).rejects.toMatchObject({ name: 'AbortError' });
  });
});
