// @vitest-environment jsdom
import type { LogbookEventSource } from '@boardsesh/analytics';
import { DEFAULT_LOGBOOK_FILTERS, DEFAULT_LOGBOOK_SORT, logbookSortFor } from '@boardsesh/logbook';
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const analytics = vi.hoisted(() => ({ track: vi.fn() }));
vi.mock('../../../lib/analytics', () => ({ track: analytics.track }));
vi.mock('../../../lib/logbook-prefs-store', () => ({
  loadLogbookPrefs: vi.fn(() => Promise.resolve(null)),
  saveLogbookPrefs: vi.fn(() => Promise.resolve()),
}));

import { loadLogbookPrefs } from '../../../lib/logbook-prefs-store';
import { useLogbookFilters } from '../use-logbook-filters';

// Session-only state hydrates at once, so every change commits synchronously.
function renderFilters(source: LogbookEventSource = 'own_profile') {
  return renderHook(() => useLogbookFilters({ persist: false, source }));
}

beforeEach(() => {
  vi.useFakeTimers();
  analytics.track.mockClear();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('useLogbookFilters', () => {
  it.each([
    ['handleCapsuleFilters', 'capsule'],
    ['handleRailFilters', 'rail'],
    ['handleSheetFilters', 'sheet'],
    ['handleTokenFilters', 'token'],
  ] as const)('%s tracks one change from %s, then commits it', (handler, surface) => {
    const { result } = renderFilters();
    act(() => result.current[handler]({ minGrade: 12, maxGrade: 20 }));
    expect(analytics.track).toHaveBeenCalledExactlyOnceWith('Logbook Filter Changed', {
      fields: 'maxGrade,minGrade',
      surface,
      source: 'own_profile',
    });
    expect(result.current.filters).toMatchObject({ minGrade: 12, maxGrade: 20 });
  });

  it('tracks a setter pick with its own surface', () => {
    const { result } = renderFilters();
    act(() => result.current.changeFilters({ setterUsernames: ['alex'] }, 'setter_picker'));
    expect(analytics.track).toHaveBeenCalledExactlyOnceWith('Logbook Filter Changed', {
      fields: 'setterUsernames',
      surface: 'setter_picker',
      source: 'own_profile',
    });
    expect(result.current.filters.setterUsernames).toEqual(['alex']);
  });

  it.each([
    ['handleCapsuleSort', 'capsule'],
    ['handleSheetSort', 'sheet'],
    ['handleTokenSort', 'token'],
  ] as const)('%s tracks the preset, key and order from %s', (handler, surface) => {
    const { result } = renderFilters();
    act(() => result.current[handler](logbookSortFor('grade', 'asc')));
    expect(analytics.track).toHaveBeenCalledExactlyOnceWith('Logbook Sort Changed', {
      preset: 'easiest',
      sortKey: 'grade',
      direction: 'asc',
      surface,
      source: 'own_profile',
    });
    expect(result.current.sort).toEqual(logbookSortFor('grade', 'asc'));
  });

  it('names a field sort as custom', () => {
    const { result } = renderFilters();
    act(() => result.current.handleSheetSort(logbookSortFor('attemptCount', 'desc')));
    expect(analytics.track).toHaveBeenCalledWith(
      'Logbook Sort Changed',
      expect.objectContaining({ preset: 'custom', sortKey: 'attemptCount', direction: 'desc' }),
    );
  });

  it("says when the change was made on someone else's logbook", () => {
    const { result } = renderFilters('public_profile');
    act(() => result.current.handleCapsuleFilters({ benchmarkOnly: true }));
    act(() => result.current.handleCapsuleSort(logbookSortFor('grade', 'desc')));
    act(() => result.current.handleNameChange('crimp'));
    act(() => {
      vi.advanceTimersByTime(300);
    });
    expect(analytics.track.mock.calls.map(([, properties]) => properties.source)).toEqual([
      'public_profile',
      'public_profile',
      'public_profile',
    ]);
  });

  it('commits the name 300 ms after the last keystroke and tracks only its length, once', () => {
    const { result } = renderFilters();
    act(() => result.current.handleNameChange('c'));
    act(() => result.current.handleNameChange('cri'));
    act(() => result.current.handleNameChange('crimp '));
    act(() => {
      vi.advanceTimersByTime(299);
    });
    expect(result.current.name).toBe('');
    expect(analytics.track).not.toHaveBeenCalled();
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(result.current.name).toBe('crimp');
    expect(analytics.track).toHaveBeenCalledExactlyOnceWith('Logbook Searched', { length: 5, source: 'own_profile' });
  });

  it('commits a cleared name without calling it a search', () => {
    const { result } = renderFilters();
    act(() => result.current.handleNameChange('crimp'));
    act(() => {
      vi.advanceTimersByTime(300);
    });
    analytics.track.mockClear();
    act(() => result.current.handleNameChange(''));
    act(() => {
      vi.advanceTimersByTime(300);
    });
    expect(result.current.name).toBe('');
    expect(analytics.track).not.toHaveBeenCalled();
  });

  it('clears the name at once and drops a term still waiting to commit', () => {
    const { result } = renderFilters();
    act(() => result.current.handleNameChange('crimp'));
    act(() => result.current.clearName());
    act(() => {
      vi.advanceTimersByTime(300);
    });
    expect(result.current.name).toBe('');
    expect(analytics.track).not.toHaveBeenCalled();
  });

  it("resets filters, sort and name from the sheet's Reset", () => {
    const { result } = renderFilters();
    act(() => result.current.handleSheetFilters({ minQuality: 4 }));
    act(() => result.current.handleSheetSort(logbookSortFor('climbName', 'asc')));
    act(() => result.current.handleNameChange('crimp'));
    analytics.track.mockClear();
    act(() => result.current.handleReset());
    act(() => {
      vi.advanceTimersByTime(300);
    });
    expect(analytics.track).toHaveBeenCalledExactlyOnceWith('Logbook Filter Changed', {
      fields: 'reset',
      surface: 'sheet',
      source: 'own_profile',
    });
    expect(result.current.filters).toEqual(DEFAULT_LOGBOOK_FILTERS);
    expect(result.current.sort).toEqual(DEFAULT_LOGBOOK_SORT);
    expect(result.current.name).toBe('');
  });

  it("clears every filter and the name from the empty state's Clear filters, keeping the sort", () => {
    const { result } = renderFilters();
    act(() => result.current.handleSheetFilters({ benchmarkOnly: true }));
    act(() => result.current.handleSheetSort(logbookSortFor('grade', 'desc')));
    act(() => result.current.handleNameChange('crimp'));
    act(() => {
      vi.advanceTimersByTime(300);
    });
    analytics.track.mockClear();
    act(() => result.current.handleClearFilters());
    expect(analytics.track).toHaveBeenCalledExactlyOnceWith('Logbook Filter Changed', {
      fields: 'all',
      surface: 'empty_state',
      source: 'own_profile',
    });
    expect(result.current.filters).toEqual(DEFAULT_LOGBOOK_FILTERS);
    expect(result.current.name).toBe('');
    expect(result.current.sort).toEqual(logbookSortFor('grade', 'desc'));
  });

  it('keeps every handler across state changes, so memo’d controls hold', () => {
    const { result } = renderFilters();
    const first = result.current;
    act(() => result.current.handleCapsuleFilters({ benchmarkOnly: true }));
    act(() => result.current.handleNameChange('crimp'));
    act(() => {
      vi.advanceTimersByTime(300);
    });
    const handlers = [
      'changeFilters',
      'handleCapsuleFilters',
      'handleRailFilters',
      'handleSheetFilters',
      'handleTokenFilters',
      'handleCapsuleSort',
      'handleSheetSort',
      'handleTokenSort',
      'handleNameChange',
      'clearName',
      'handleReset',
      'handleClearFilters',
    ] as const;
    for (const handler of handlers) {
      expect(result.current[handler]).toBe(first[handler]);
    }
  });

  // Restoring your saved filters is not a change you made: no logbook event.
  it('fires no event while your saved filters and sort restore', async () => {
    vi.mocked(loadLogbookPrefs).mockResolvedValueOnce({
      filters: { ...DEFAULT_LOGBOOK_FILTERS, benchmarkOnly: true, minGrade: 12 },
      sort: logbookSortFor('grade', 'desc'),
    });
    const { result } = renderHook(() => useLogbookFilters({ persist: true, source: 'own_profile' }));
    expect(result.current.hydrated).toBe(false);
    await act(async () => {
      await Promise.resolve();
    });
    expect(result.current.hydrated).toBe(true);
    expect(result.current.filters).toMatchObject({ benchmarkOnly: true, minGrade: 12 });
    expect(result.current.sort).toEqual(logbookSortFor('grade', 'desc'));
    expect(analytics.track).not.toHaveBeenCalled();
  });

  it('drops a pending term on unmount', () => {
    const { result, unmount } = renderFilters();
    act(() => result.current.handleNameChange('crimp'));
    unmount();
    vi.advanceTimersByTime(300);
    expect(analytics.track).not.toHaveBeenCalled();
  });
});
