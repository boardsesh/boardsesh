// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_CLIMB_FILTER_STATE, DEFAULT_CLIMB_BOARD_FILTER_STATE } from '@boardsesh/climb-filters';
import type { LastSearch } from '../../../lib/last-search-store';

const storage = vi.hoisted(() => ({ getLastSearch: vi.fn(), saveLastSearch: vi.fn() }));
vi.mock('../../../lib/last-search-store', () => storage);
import { usePersistedClimbSearch } from '../use-persisted-climb-search';
import { resetClimbSearchIntentForTests, setClimbSearchIntent } from '../../../lib/climb-search-intent';

type Options = Parameters<typeof usePersistedClimbSearch>[0];
function deferredSearch() {
  let resolve!: (search: LastSearch | null) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<LastSearch | null>((complete, fail) => {
    resolve = complete;
    reject = fail;
  });
  return { promise, resolve, reject };
}
function saved(searchText: string): LastSearch {
  return {
    filters: DEFAULT_CLIMB_FILTER_STATE,
    boardFilters: DEFAULT_CLIMB_BOARD_FILTER_STATE,
    searchText,
    boardKey: 'kilter|1|2|3',
    updatedAt: 1,
  };
}
function setup() {
  const initialProps: Options = {
    boardConfig: { boardName: 'kilter', layoutId: 1, sizeId: 2, setIds: '3', angle: 40 },
    filters: DEFAULT_CLIMB_FILTER_STATE,
    boardFilters: DEFAULT_CLIMB_BOARD_FILTER_STATE,
    name: '',
    isAuthenticated: true,
    replaceSearch: vi.fn(),
  };
  return { ...renderHook(usePersistedClimbSearch, { initialProps }), initialProps };
}
async function finish(request: ReturnType<typeof deferredSearch>, search: LastSearch | null) {
  await act(async () => {
    request.resolve(search);
    await request.promise;
  });
}
beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
});
afterEach(() => {
  vi.useRealTimers();
  resetClimbSearchIntentForTests();
});

describe('usePersistedClimbSearch', () => {
  it('applies a search another screen left only after the restore, and only once', async () => {
    const request = deferredSearch();
    storage.getLastSearch.mockReturnValueOnce(request.promise);
    const intentFilters = { ...DEFAULT_CLIMB_FILTER_STATE, minGrade: 20, maxGrade: 21, hideCompleted: true };
    setClimbSearchIntent({
      boardType: 'kilter',
      layoutId: 1,
      filters: intentFilters,
      boardFilters: { onlyBenchmarks: true },
    });
    const screen = setup();
    expect(screen.initialProps.replaceSearch).not.toHaveBeenCalled();
    await finish(request, saved('last search'));
    expect(screen.initialProps.replaceSearch).toHaveBeenNthCalledWith(
      1,
      DEFAULT_CLIMB_FILTER_STATE,
      'last search',
      DEFAULT_CLIMB_BOARD_FILTER_STATE,
    );
    expect(screen.initialProps.replaceSearch).toHaveBeenLastCalledWith(intentFilters, '', { onlyBenchmarks: true });
    screen.rerender({ ...screen.initialProps, name: 'typed' });
    expect(screen.initialProps.replaceSearch).toHaveBeenCalledTimes(2);
    screen.unmount();
  });

  it('applies a search left while the tab is already open, and waits for its board', async () => {
    const request = deferredSearch();
    storage.getLastSearch.mockReturnValueOnce(request.promise);
    const screen = setup();
    await finish(request, null);
    const replace = screen.initialProps.replaceSearch as ReturnType<typeof vi.fn>;
    replace.mockClear();
    const intent = {
      boardType: 'moonboard',
      layoutId: 2,
      filters: { ...DEFAULT_CLIMB_FILTER_STATE, hideCompleted: true },
      boardFilters: { onlyBenchmarks: true },
    };
    act(() => {
      setClimbSearchIntent(intent);
    });
    // Still on the Kilter: the MoonBoard search waits for its board.
    expect(replace).not.toHaveBeenCalled();
    screen.rerender({
      ...screen.initialProps,
      boardConfig: { boardName: 'moonboard', layoutId: 2, sizeId: 1, setIds: '1', angle: 40 },
    });
    expect(replace).toHaveBeenLastCalledWith(intent.filters, '', { onlyBenchmarks: true });
    screen.unmount();
  });

  it('ignores a previous board restore that completes after the current board', async () => {
    const first = deferredSearch();
    const second = deferredSearch();
    storage.getLastSearch.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    const screen = setup();
    screen.rerender({ ...screen.initialProps, boardConfig: { ...screen.initialProps.boardConfig!, layoutId: 2 } });
    expect(screen.result.current).toBe(false);
    await finish(second, saved('current'));
    expect(screen.result.current).toBe(true);
    await finish(first, saved('stale'));
    expect(screen.initialProps.replaceSearch).toHaveBeenCalledExactlyOnceWith(
      DEFAULT_CLIMB_FILTER_STATE,
      'current',
      DEFAULT_CLIMB_BOARD_FILTER_STATE,
    );
    screen.unmount();
  });

  it('gates saves and cancels the old save timer while auth restoration is pending', async () => {
    const signedIn = deferredSearch();
    const signedOut = deferredSearch();
    storage.getLastSearch.mockReturnValueOnce(signedIn.promise).mockReturnValueOnce(signedOut.promise);
    const screen = setup();
    act(() => {
      vi.advanceTimersByTime(600);
    });
    expect(storage.saveLastSearch).not.toHaveBeenCalled();
    await finish(signedIn, saved('old'));
    screen.rerender({ ...screen.initialProps, name: 'old' });
    act(() => {
      vi.advanceTimersByTime(500);
    });
    screen.rerender({ ...screen.initialProps, name: 'old', isAuthenticated: false });
    expect(screen.result.current).toBe(false);
    act(() => {
      vi.advanceTimersByTime(600);
    });
    expect(storage.saveLastSearch).not.toHaveBeenCalled();
    await finish(signedOut, {
      ...saved('public'),
      filters: { ...DEFAULT_CLIMB_FILTER_STATE, status: 'drafts', onlyFavorited: true },
    });
    expect(screen.initialProps.replaceSearch).toHaveBeenLastCalledWith(
      expect.objectContaining({ status: 'any', onlyFavorited: undefined }),
      'public',
      DEFAULT_CLIMB_BOARD_FILTER_STATE,
    );
    screen.rerender({ ...screen.initialProps, name: 'public', isAuthenticated: false });
    act(() => {
      vi.advanceTimersByTime(599);
    });
    expect(storage.saveLastSearch).not.toHaveBeenCalled();
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(storage.saveLastSearch).toHaveBeenCalledExactlyOnceWith(
      screen.initialProps.boardConfig,
      DEFAULT_CLIMB_FILTER_STATE,
      'public',
      DEFAULT_CLIMB_BOARD_FILTER_STATE,
    );
    screen.unmount();
  });

  it('keeps the whole search, name included, when only the angle changes', async () => {
    const request = deferredSearch();
    storage.getLastSearch.mockReturnValueOnce(request.promise);
    const screen = setup();
    await finish(request, saved('crimpy'));
    const restored = { ...screen.initialProps, name: 'crimpy' };
    screen.rerender(restored);
    screen.rerender({ ...restored, boardConfig: { ...restored.boardConfig!, angle: 25 } });
    expect(screen.result.current).toBe(true);
    expect(storage.getLastSearch).toHaveBeenCalledTimes(1);
    expect(screen.initialProps.replaceSearch).toHaveBeenCalledTimes(1);
    act(() => {
      vi.advanceTimersByTime(600);
    });
    expect(storage.saveLastSearch).toHaveBeenLastCalledWith(
      { ...restored.boardConfig, angle: 25 },
      DEFAULT_CLIMB_FILTER_STATE,
      'crimpy',
      DEFAULT_CLIMB_BOARD_FILTER_STATE,
    );
    screen.unmount();
  });

  it('keeps the filters but clears the name and hold picks on another board, without a storage read', async () => {
    const request = deferredSearch();
    storage.getLastSearch.mockReturnValueOnce(request.promise);
    const screen = setup();
    await finish(request, saved('crimpy'));
    const gradeFilters = { ...DEFAULT_CLIMB_FILTER_STATE, minGrade: 16, maxGrade: 18, includeOtherAngles: true };
    const restored = {
      ...screen.initialProps,
      name: 'crimpy',
      filters: gradeFilters,
      boardFilters: { onlyBenchmarks: true, holdsFilter: { hold_5: { HAND: 'include' as const } } },
    };
    screen.rerender(restored);
    screen.rerender({
      ...restored,
      boardConfig: { boardName: 'moonboard', layoutId: 2, sizeId: 1, setIds: '4', angle: 40 },
    });
    expect(screen.result.current).toBe(true);
    expect(storage.getLastSearch).toHaveBeenCalledTimes(1);
    // Other angles only applies on boards whose climbs are angle-bound (Woods), so it drops.
    expect(screen.initialProps.replaceSearch).toHaveBeenLastCalledWith(
      { ...DEFAULT_CLIMB_FILTER_STATE, minGrade: 16, maxGrade: 18 },
      '',
      { onlyBenchmarks: true },
    );
    screen.unmount();
  });

  it('keeps the name when the same board comes back after a gap', async () => {
    const request = deferredSearch();
    storage.getLastSearch.mockReturnValueOnce(request.promise);
    const screen = setup();
    await finish(request, saved('crimpy'));
    const restored = { ...screen.initialProps, name: 'crimpy' };
    screen.rerender(restored);
    screen.rerender({ ...restored, boardConfig: null });
    screen.rerender(restored);
    expect(screen.result.current).toBe(true);
    expect(screen.initialProps.replaceSearch).toHaveBeenCalledTimes(1);
    screen.unmount();
  });

  it('reads storage again, not clearing the name, after a sign-out read is cut short', async () => {
    const signedIn = deferredSearch();
    const signedOut = deferredSearch();
    const signedInAgain = deferredSearch();
    storage.getLastSearch
      .mockReturnValueOnce(signedIn.promise)
      .mockReturnValueOnce(signedOut.promise)
      .mockReturnValueOnce(signedInAgain.promise);
    const screen = setup();
    await finish(signedIn, saved('crimpy'));
    const restored = { ...screen.initialProps, name: 'crimpy' };
    screen.rerender(restored);
    screen.rerender({ ...restored, isAuthenticated: false });
    screen.rerender(restored);
    expect(storage.getLastSearch).toHaveBeenCalledTimes(3);
    await finish(signedInAgain, saved('crimpy'));
    expect(screen.initialProps.replaceSearch).toHaveBeenCalledTimes(2);
    expect(screen.initialProps.replaceSearch).toHaveBeenLastCalledWith(
      DEFAULT_CLIMB_FILTER_STATE,
      'crimpy',
      DEFAULT_CLIMB_BOARD_FILTER_STATE,
    );
    screen.unmount();
  });

  it('uses clean defaults after a failed read and becomes ready', async () => {
    const request = deferredSearch();
    storage.getLastSearch.mockReturnValueOnce(request.promise);
    const screen = setup();
    await act(async () => {
      request.reject(new Error('storage unavailable'));
      await request.promise.catch(() => {});
    });
    expect(screen.result.current).toBe(true);
    expect(screen.initialProps.replaceSearch).toHaveBeenCalledExactlyOnceWith(
      DEFAULT_CLIMB_FILTER_STATE,
      '',
      DEFAULT_CLIMB_BOARD_FILTER_STATE,
    );
    screen.unmount();
  });

  it('ignores a read after unmount and never starts a save', async () => {
    const request = deferredSearch();
    storage.getLastSearch.mockReturnValueOnce(request.promise);
    const screen = setup();
    screen.unmount();
    await finish(request, saved('late'));
    act(() => {
      vi.advanceTimersByTime(600);
    });
    expect(screen.initialProps.replaceSearch).not.toHaveBeenCalled();
    expect(storage.saveLastSearch).not.toHaveBeenCalled();
  });
});
