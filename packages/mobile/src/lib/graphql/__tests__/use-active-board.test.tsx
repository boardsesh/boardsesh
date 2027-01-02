// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, waitFor, act } from '@testing-library/react';
import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider, onlineManager } from '@tanstack/react-query';
import type { UserBoard } from '@boardsesh/shared-schema';
const rollout = vi.hoisted(() => ({ enabled: false }));
vi.mock('../../../providers/feature-flags-provider', () => ({ useFeatureFlag: () => rollout.enabled }));

// AsyncStorage-backed preference store (in-memory).
vi.mock('@react-native-async-storage/async-storage', () => {
  let storage: Record<string, string> = {};
  const setItem = vi.fn(async (key: string, value: string) => {
    storage[key] = value;
  });
  return {
    default: {
      getItem: vi.fn(async (key: string) => storage[key] ?? null),
      setItem,
      removeItem: vi.fn(async (key: string) => {
        delete storage[key];
      }),
      __reset: () => {
        storage = {};
      },
      __restoreSetItem: () => {
        setItem.mockImplementation(async (key: string, value: string) => {
          storage[key] = value;
        });
      },
    },
  };
});

const storedBoard = {
  uuid: 'stored-1',
  boardType: 'tension',
  layoutId: 9,
  sizeId: 8,
  setIds: '7',
  angle: 25,
} as unknown as UserBoard;
const otherBoard = {
  uuid: 'other-1',
  boardType: 'kilter',
  layoutId: 1,
  sizeId: 2,
  setIds: '3',
  angle: 40,
} as unknown as UserBoard;

function wrapper(queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })) {
  return ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
}

async function resetAsyncStorage() {
  const asyncStorage = (await import('@react-native-async-storage/async-storage')).default as unknown as {
    __reset: () => void;
  };
  asyncStorage.__reset();
}

describe('useActiveBoard', () => {
  beforeEach(async () => {
    rollout.enabled = false;
    vi.clearAllMocks();
    vi.resetModules();
    await resetAsyncStorage();
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    const asyncStorage = (await import('@react-native-async-storage/async-storage'))
      .default as (typeof import('@react-native-async-storage/async-storage'))['default'] & {
      __restoreSetItem: () => void;
    };
    asyncStorage.__restoreSetItem();
    onlineManager.setOnline(true);
  });

  it('hides an offline Quantum selection until enabled without changing the saved preference', async () => {
    const quantum = {
      ...storedBoard,
      uuid: 'quantum',
      boardType: 'quantum',
      layoutId: 9101,
      sizeId: 9201,
      setIds: '1',
    };
    const { setStoredActiveBoard, getStoredActiveBoard } = await import('../../active-board-store');
    await setStoredActiveBoard(quantum);
    onlineManager.setOnline(false);
    const { useActiveBoard, ACTIVE_BOARD_QUERY_KEY } = await import('../use-active-board');
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { result, rerender } = renderHook(() => useActiveBoard(), { wrapper: wrapper(queryClient) });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toBeNull();
    expect(queryClient.getQueryData(ACTIVE_BOARD_QUERY_KEY)).toMatchObject(quantum);
    rollout.enabled = true;
    rerender();
    expect(result.current.data).toMatchObject(quantum);
    rollout.enabled = false;
    rerender();
    expect(result.current.data).toBeNull();
    await expect(getStoredActiveBoard()).resolves.toMatchObject(quantum);
  });

  it('refuses selecting Quantum while disabled', async () => {
    const { useSetActiveBoard, ACTIVE_BOARD_QUERY_KEY } = await import('../use-active-board');
    const { getStoredActiveBoard } = await import('../../active-board-store');
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { result } = renderHook(() => useSetActiveBoard(), { wrapper: wrapper(queryClient) });
    await expect(
      result.current({ ...storedBoard, boardType: 'quantum', layoutId: 9101, sizeId: 9201, setIds: '1' }),
    ).resolves.toBe(false);
    expect(queryClient.getQueryData(ACTIVE_BOARD_QUERY_KEY)).toBeUndefined();
    await expect(getStoredActiveBoard()).resolves.toBeNull();
  });

  it('restores the previous stored board if a guarded selection is canceled during storage', async () => {
    const { useSetActiveBoard } = await import('../use-active-board');
    const { getStoredActiveBoard, setStoredActiveBoard } = await import('../../active-board-store');
    const asyncStorage = (await import('@react-native-async-storage/async-storage')).default;
    await setStoredActiveBoard(storedBoard);
    const originalWrite = asyncStorage.setItem.bind(asyncStorage);
    let resumeWrite = () => {};
    const hold = new Promise<void>((resolve) => {
      resumeWrite = resolve;
    });
    let announceWrite = () => {};
    const written = new Promise<void>((resolve) => {
      announceWrite = resolve;
    });
    vi.spyOn(asyncStorage, 'setItem').mockImplementationOnce(async (key, payload) => {
      await originalWrite(key, payload);
      announceWrite();
      await hold;
    });
    const { result } = renderHook(() => useSetActiveBoard(), { wrapper: wrapper() });
    let current = true;
    const writing = result.current(otherBoard, () => current);
    await written;
    current = false;
    resumeWrite();
    await expect(writing).resolves.toBe(false);
    await expect(getStoredActiveBoard()).resolves.toMatchObject(storedBoard);
  });

  it('drops a queued Quantum selection when its flag is revoked before persistence', async () => {
    rollout.enabled = true;
    const { useSetActiveBoard } = await import('../use-active-board');
    const asyncStorage = (await import('@react-native-async-storage/async-storage')).default;
    const originalSetItem = vi.mocked(asyncStorage).setItem.getMockImplementation()!;
    let release: () => void = () => {};
    let started: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const firstStarted = new Promise<void>((resolve) => {
      started = resolve;
    });
    const write = vi.spyOn(asyncStorage, 'setItem').mockImplementation(async (...args) => {
      started();
      await gate;
      return originalSetItem(...args);
    });
    const { result, rerender } = renderHook(() => useSetActiveBoard(), { wrapper: wrapper() });
    const first = result.current(storedBoard);
    await firstStarted;
    const queued = result.current({ ...storedBoard, boardType: 'quantum', layoutId: 9101, sizeId: 9201, setIds: '1' });
    rollout.enabled = false;
    rerender();
    release();
    await first;
    await expect(queued).resolves.toBe(false);
    expect(write).toHaveBeenCalledTimes(1);
  });

  it('returns the stored board', async () => {
    const { setStoredActiveBoard } = await import('../../active-board-store');
    await setStoredActiveBoard(storedBoard);

    const { useActiveBoard } = await import('../use-active-board');
    const { result } = renderHook(() => useActiveBoard(), { wrapper: wrapper() });

    await waitFor(() => expect(result.current.data).toEqual(storedBoard));
  });

  it('returns null when nothing is stored — no server fallback', async () => {
    const { useActiveBoard } = await import('../use-active-board');
    const { result } = renderHook(() => useActiveBoard(), { wrapper: wrapper() });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toBeNull();
  });

  it('retries a local read while offline without waiting for connectivity', async () => {
    const { setStoredActiveBoard } = await import('../../active-board-store');
    const asyncStorage = (await import('@react-native-async-storage/async-storage')).default;
    const { useActiveBoard } = await import('../use-active-board');
    const readStoredPreference = vi.spyOn(asyncStorage, 'getItem');
    const removeStoredPreference = vi.spyOn(asyncStorage, 'removeItem');
    await setStoredActiveBoard(storedBoard);
    readStoredPreference
      .mockRejectedValueOnce(new Error('Storage temporarily unavailable'))
      .mockRejectedValueOnce(new Error('Storage still unavailable'));
    onlineManager.setOnline(false);
    const queryClient = new QueryClient({
      defaultOptions: { queries: { networkMode: 'offlineFirst', retry: 2, retryDelay: 0 } },
    });

    const { result } = renderHook(() => useActiveBoard(), { wrapper: wrapper(queryClient) });

    await waitFor(() => expect(result.current.data).toEqual(storedBoard));
    expect(result.current.isSuccess).toBe(true);
    expect(readStoredPreference).toHaveBeenCalledTimes(3);
    expect(onlineManager.isOnline()).toBe(false);
    expect(removeStoredPreference).not.toHaveBeenCalled();
  });

  it('bounds failed reads and restores the saved board on retry without rewriting it', async () => {
    const { setStoredActiveBoard, getStoredActiveBoard } = await import('../../active-board-store');
    const asyncStorage = (await import('@react-native-async-storage/async-storage')).default;
    const { useActiveBoard } = await import('../use-active-board');
    const readStoredPreference = vi.spyOn(asyncStorage, 'getItem');
    const writeStoredPreference = vi.spyOn(asyncStorage, 'setItem');
    const removeStoredPreference = vi.spyOn(asyncStorage, 'removeItem');
    await setStoredActiveBoard(storedBoard);
    for (let attempt = 0; attempt < 3; attempt += 1) {
      readStoredPreference.mockRejectedValueOnce(new Error('Storage temporarily unavailable'));
    }
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: 2, retryDelay: 0 } } });
    const { result } = renderHook(() => useActiveBoard(), { wrapper: wrapper(queryClient) });

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.data).toBeUndefined();
    expect(result.current.isSuccess).toBe(false);
    expect(readStoredPreference).toHaveBeenCalledTimes(3);

    await act(async () => {
      await result.current.refetch();
    });

    await waitFor(() => expect(result.current.data).toEqual(storedBoard));
    expect(result.current.isSuccess).toBe(true);
    await expect(getStoredActiveBoard()).resolves.toEqual(storedBoard);
    expect(writeStoredPreference).toHaveBeenCalledTimes(1);
    expect(removeStoredPreference).not.toHaveBeenCalled();
  });

  it('setActiveBoard persists and updates the cache so reads see the new board', async () => {
    const { useActiveBoard, useSetActiveBoard } = await import('../use-active-board');
    const { getStoredActiveBoard } = await import('../../active-board-store');
    const sharedWrapper = wrapper();

    const read = renderHook(() => useActiveBoard(), { wrapper: sharedWrapper });
    const setter = renderHook(() => useSetActiveBoard(), { wrapper: sharedWrapper });
    await waitFor(() => expect(read.result.current.isSuccess).toBe(true));
    expect(read.result.current.data).toBeNull();

    await act(async () => {
      await setter.result.current(storedBoard);
    });

    await waitFor(() => expect(read.result.current.data).toEqual(storedBoard));
    await expect(getStoredActiveBoard()).resolves.toEqual(storedBoard);
  });

  it('setActiveBoard switches from one board to another', async () => {
    const { setStoredActiveBoard } = await import('../../active-board-store');
    await setStoredActiveBoard(storedBoard);

    const { useActiveBoard, useSetActiveBoard } = await import('../use-active-board');
    const { getStoredActiveBoard } = await import('../../active-board-store');
    const sharedWrapper = wrapper();

    const read = renderHook(() => useActiveBoard(), { wrapper: sharedWrapper });
    const setter = renderHook(() => useSetActiveBoard(), { wrapper: sharedWrapper });
    await waitFor(() => expect(read.result.current.data).toEqual(storedBoard));

    await act(async () => {
      await setter.result.current(otherBoard);
    });

    await waitFor(() => expect(read.result.current.data).toEqual(otherBoard));
    await expect(getStoredActiveBoard()).resolves.toEqual(otherBoard);
  });

  it('keeps the displayed board fenced on a fresh render while switch persistence is pending', async () => {
    const { useActiveBoard, useSetActiveBoard } = await import('../use-active-board');
    const { setStoredActiveBoard } = await import('../../active-board-store');
    const asyncStorage = (await import('@react-native-async-storage/async-storage')).default;
    await setStoredActiveBoard(storedBoard);
    const { result, rerender } = renderHook(
      () => ({
        selection: useActiveBoard(),
        select: useSetActiveBoard(),
      }),
      { wrapper: wrapper() },
    );
    await waitFor(() => expect(result.current.selection.data?.uuid).toBe(storedBoard.uuid));
    const oldSelection = result.current.selection.isBoardSelectionCurrent;
    expect(oldSelection()).toBe(true);

    let finishStorageWrite!: () => void;
    const pendingStorage = new Promise<void>((resolve) => {
      finishStorageWrite = resolve;
    });
    vi.spyOn(asyncStorage, 'setItem').mockImplementationOnce(() => pendingStorage);
    const switching = result.current.select(otherBoard);
    rerender();
    expect(result.current.selection.data?.uuid).toBe(storedBoard.uuid);
    const rerenderedSelection = result.current.selection.isBoardSelectionCurrent;
    expect(oldSelection()).toBe(false);
    expect(rerenderedSelection()).toBe(false);

    await act(async () => {
      finishStorageWrite();
      await switching;
    });
    // Even before a new render, the stale cache projection can no longer authorize A.
    expect(rerenderedSelection()).toBe(false);
    await waitFor(() => expect(result.current.selection.data?.uuid).toBe(otherBoard.uuid));
    expect(result.current.selection.isBoardSelectionCurrent()).toBe(true);
  });

  it('renews the displayed selection after a failed write leaves the board cache unchanged', async () => {
    const { useActiveBoard, useSetActiveBoard } = await import('../use-active-board');
    const { setStoredActiveBoard } = await import('../../active-board-store');
    const asyncStorage = (await import('@react-native-async-storage/async-storage')).default;
    await setStoredActiveBoard(storedBoard);
    const sharedWrapper = wrapper();
    const read = renderHook(() => useActiveBoard(), { wrapper: sharedWrapper });
    const setter = renderHook(() => useSetActiveBoard(), { wrapper: sharedWrapper });
    await waitFor(() => expect(read.result.current.data?.uuid).toBe(storedBoard.uuid));
    const previousSelection = read.result.current.isBoardSelectionCurrent;
    expect(previousSelection()).toBe(true);

    vi.spyOn(asyncStorage, 'setItem').mockRejectedValueOnce(new Error('Board storage is unavailable'));
    await act(async () => {
      const failedSwitch = setter.result.current(otherBoard);
      expect(previousSelection()).toBe(false);
      await expect(failedSwitch).rejects.toThrow('Board storage is unavailable');
    });

    expect(read.result.current.data?.uuid).toBe(storedBoard.uuid);
    expect(previousSelection()).toBe(false);
    await waitFor(() => expect(read.result.current.isBoardSelectionCurrent()).toBe(true));
  });

  it('does not publish a persisted board after the owning join operation becomes stale', async () => {
    const { ACTIVE_BOARD_QUERY_KEY, useSetActiveBoard } = await import('../use-active-board');
    const asyncStorage = (await import('@react-native-async-storage/async-storage'))
      .default as (typeof import('@react-native-async-storage/async-storage'))['default'] & {
      __restoreSetItem: () => void;
    };
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const setter = renderHook(() => useSetActiveBoard(), { wrapper: wrapper(queryClient) });
    let markStorageWriteStarted: () => void = () => {};
    const storageWriteStarted = new Promise<void>((resolve) => {
      markStorageWriteStarted = resolve;
    });
    let finishStorageWrite: () => void = () => {};
    const storageWriteGate = new Promise<void>((resolve) => {
      finishStorageWrite = resolve;
    });
    const setPreference = vi.spyOn(asyncStorage, 'setItem').mockImplementation(async () => {
      markStorageWriteStarted();
      await storageWriteGate;
    });
    let operationCurrent = true;
    let accepted = true;

    const pendingWrite = setter.result.current(otherBoard, () => operationCurrent);
    await storageWriteStarted;
    operationCurrent = false;
    finishStorageWrite();
    await act(async () => {
      accepted = await pendingWrite;
    });

    expect(setPreference).toHaveBeenCalledTimes(1);
    expect(accepted).toBe(false);
    expect(queryClient.getQueryData(ACTIVE_BOARD_QUERY_KEY)).toBeUndefined();
  });

  it('fences a stale conditional heal as soon as a newer user selection starts', async () => {
    const { getActiveBoardWriteGeneration, useSetActiveBoard, useSetActiveBoardIfCurrentGeneration } =
      await import('../use-active-board');
    const { getStoredActiveBoard } = await import('../../active-board-store');
    const sharedWrapper = wrapper();
    const setter = renderHook(() => useSetActiveBoard(), { wrapper: sharedWrapper });
    const conditionalSetter = renderHook(() => useSetActiveBoardIfCurrentGeneration(), { wrapper: sharedWrapper });
    const staleGeneration = getActiveBoardWriteGeneration();

    let staleHealAccepted = true;
    await act(async () => {
      const userWrite = setter.result.current(otherBoard);
      // The generation changes synchronously, before the AsyncStorage promise
      // above settles or React Query has a chance to render the new board.
      expect(getActiveBoardWriteGeneration()).toBe(staleGeneration + 1);
      staleHealAccepted = await conditionalSetter.result.current(staleGeneration, storedBoard);
      await userWrite;
    });

    expect(staleHealAccepted).toBe(false);
    await expect(getStoredActiveBoard()).resolves.toEqual(otherBoard);
  });

  // Mirrors what AuthProvider.signOut does: removeQueries on the active-board
  // key must evict the staleTime: Infinity entry so the next signed-in user
  // doesn't inherit the previous user's board from the in-memory cache.
  it('removeQueries(ACTIVE_BOARD_QUERY_KEY) evicts the cached board', async () => {
    const { setStoredActiveBoard } = await import('../../active-board-store');
    await setStoredActiveBoard(storedBoard);

    const { useActiveBoard, ACTIVE_BOARD_QUERY_KEY } = await import('../use-active-board');
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const sharedWrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    );

    const { result } = renderHook(() => useActiveBoard(), { wrapper: sharedWrapper });
    await waitFor(() => expect(result.current.data).toEqual(storedBoard));

    act(() => {
      queryClient.removeQueries({ queryKey: ACTIVE_BOARD_QUERY_KEY });
    });

    expect(queryClient.getQueryData(ACTIVE_BOARD_QUERY_KEY)).toBeUndefined();
  });

  it('withdraws cached metadata synchronously before query cancellation and rejects old selection callbacks', async () => {
    const { useActiveBoard, useSetActiveBoard } = await import('../use-active-board');
    const { getStoredActiveBoard } = await import('../../active-board-store');
    const { invalidateCredentialSnapshots } = await import('../../privacy/privacy-cache');
    const sharedWrapper = wrapper();
    const read = renderHook(() => useActiveBoard(), { wrapper: sharedWrapper });
    const setter = renderHook(() => useSetActiveBoard(), { wrapper: sharedWrapper });
    const protectedBoard = { ...storedBoard, name: 'Private home', ownerId: 'setter', locationName: 'Address' };
    await act(async () => {
      await setter.result.current(protectedBoard);
    });
    await waitFor(() => expect(read.result.current.data?.name).toBe('Private home'));
    const staleSetter = setter.result.current;
    act(() => invalidateCredentialSnapshots());
    expect(read.result.current.data).toMatchObject({
      uuid: storedBoard.uuid,
      angle: storedBoard.angle,
      name: '',
      ownerId: null,
    });
    expect(read.result.current.data).not.toHaveProperty('locationName');
    await act(async () => {
      await staleSetter(protectedBoard);
    });
    expect(await getStoredActiveBoard()).toMatchObject({ name: '', ownerId: null });
  });
});

describe('useReadActiveBoard', () => {
  it('has a board as soon as it is written, before a render', async () => {
    vi.resetModules();
    const { useReadActiveBoard, useSetActiveBoard } = await import('../use-active-board');
    const { result } = renderHook(() => ({ read: useReadActiveBoard(), write: useSetActiveBoard() }), {
      wrapper: wrapper(),
    });
    const { read, write } = result.current;
    expect(read()).toBeNull();
    await write(otherBoard);
    expect(read()).toMatchObject({ uuid: 'other-1', angle: 40 });
  });
});
