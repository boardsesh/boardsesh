// @vitest-environment jsdom
// The Logbook screen opened with a scope (route params): the scope is applied
// as ordinary filters for the visit and never touches the climber's saved ones.
import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_LOGBOOK_FILTERS, DEFAULT_LOGBOOK_SORT, logbookSortFor } from '@boardsesh/logbook';

vi.mock('../../../lib/logbook-prefs-store', () => ({
  loadLogbookPrefs: vi.fn(() => Promise.resolve(null)),
  saveLogbookPrefs: vi.fn(() => Promise.resolve()),
}));

import { loadLogbookPrefs, saveLogbookPrefs } from '../../../lib/logbook-prefs-store';
import { useLogbookSearch } from '../use-logbook-search';

const december = { dateWindow: 'custom', fromDate: '2026-12-01', toDate: '2026-12-31' } as const;
const saved = { filters: { ...DEFAULT_LOGBOOK_FILTERS, benchmarkOnly: true }, sort: DEFAULT_LOGBOOK_SORT };

const flushHydration = () =>
  act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });

describe('useLogbookSearch with a route scope', () => {
  beforeEach(() => {
    vi.mocked(loadLogbookPrefs).mockReset().mockResolvedValue(saved);
    vi.mocked(saveLogbookPrefs).mockReset().mockResolvedValue(undefined);
  });

  it('opens at once on the defaults plus the scope, without reading saved filters', async () => {
    const { result } = renderHook(() => useLogbookSearch({ persist: true, initialFilters: december }));

    expect(result.current.hydrated).toBe(true);
    expect(result.current.filters).toEqual({ ...DEFAULT_LOGBOOK_FILTERS, ...december });
    await flushHydration();
    expect(loadLogbookPrefs).not.toHaveBeenCalled();
    // The saved Benchmarks filter is not mixed into the scoped visit.
    expect(result.current.filters.benchmarkOnly).toBe(false);
  });

  it('never saves, so the saved filters are as they were after leaving', async () => {
    const scoped = renderHook(() =>
      useLogbookSearch({ persist: true, initialFilters: { ...december, boardType: 'kilter', layoutIds: [] } }),
    );
    await act(async () => {
      scoped.result.current.setFilters({ dateWindow: 'any' });
      scoped.result.current.setSort(logbookSortFor('grade', 'desc'));
    });
    await act(async () => {
      scoped.result.current.reset();
    });
    scoped.unmount();
    expect(saveLogbookPrefs).not.toHaveBeenCalled();

    // The next unscoped visit (the Profile tab) reads the untouched saved filters.
    const later = renderHook(() => useLogbookSearch({ persist: true }));
    expect(later.result.current.hydrated).toBe(false);
    await flushHydration();
    expect(loadLogbookPrefs).toHaveBeenCalledTimes(1);
    expect(later.result.current.filters).toEqual(saved.filters);
  });

  it('keeps the saved behaviour when the route names no scope', async () => {
    const { result } = renderHook(() => useLogbookSearch({ persist: true, initialFilters: null }));
    expect(result.current.hydrated).toBe(false);
    await flushHydration();
    expect(result.current.filters).toEqual(saved.filters);

    vi.mocked(saveLogbookPrefs).mockClear();
    await act(async () => {
      result.current.setFilters({ minQuality: 3 });
    });
    expect(saveLogbookPrefs).toHaveBeenCalledTimes(1);
  });

  it('reads the scope once at mount', async () => {
    const { result, rerender } = renderHook(({ scope }) => useLogbookSearch({ persist: true, initialFilters: scope }), {
      initialProps: { scope: december as typeof december | null },
    });
    rerender({ scope: null });
    await flushHydration();
    expect(result.current.filters.dateWindow).toBe('custom');
    expect(loadLogbookPrefs).not.toHaveBeenCalled();
  });
});
