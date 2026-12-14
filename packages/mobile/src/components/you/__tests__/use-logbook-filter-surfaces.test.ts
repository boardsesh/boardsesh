// @vitest-environment jsdom
import { DEFAULT_LOGBOOK_FILTERS, type LogbookFilterState } from '@boardsesh/logbook';
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const router = vi.hoisted(() => ({ push: vi.fn() }));
const haptics = vi.hoisted(() => ({ hapticSelection: vi.fn() }));
vi.mock('../../../lib/routing/scoped-navigation', () => ({ useScopedRouter: () => router }));
vi.mock('../../../lib/haptics', () => haptics);

import { emitLogbookSetterSelection } from '../../../lib/logbook-setter-handoff';
import type { LogbookRailKind } from '../logbook-capsules';
import { useLogbookFilterSurfaces, type UseLogbookFilterSurfacesOptions } from '../use-logbook-filter-surfaces';

const pins = { pinned: new Set<LogbookRailKind>(['grade', 'angle']) };
const isPinned = (kind: LogbookRailKind) => pins.pinned.has(kind);
const changeFilters = vi.fn<UseLogbookFilterSurfacesOptions['changeFilters']>();

function renderSurfaces(overrides: Partial<UseLogbookFilterSurfacesOptions> = {}) {
  return renderHook((props: UseLogbookFilterSurfacesOptions) => useLogbookFilterSurfaces(props), {
    initialProps: { userId: 'climber-1', filters: DEFAULT_LOGBOOK_FILTERS, isPinned, changeFilters, ...overrides },
  });
}

function pushedParams(callIndex = 0): Record<string, string> {
  const [{ params }] = router.push.mock.calls[callIndex] as [{ params: Record<string, string> }];
  return params;
}

beforeEach(() => {
  vi.useFakeTimers();
  router.push.mockReset();
  haptics.hapticSelection.mockClear();
  changeFilters.mockReset();
  pins.pinned = new Set(['grade', 'angle']);
});

afterEach(() => {
  vi.useRealTimers();
});

describe('useLogbookFilterSurfaces', () => {
  it('opens one rail at a time and closes it on a second tap', () => {
    const { result } = renderSurfaces();
    expect(result.current.visibleRail).toBeNull();
    act(() => result.current.handleToggleRail('grade'));
    expect(result.current.visibleRail).toBe('grade');
    act(() => result.current.handleToggleRail('angle'));
    expect(result.current.visibleRail).toBe('angle');
    act(() => result.current.handleToggleRail('angle'));
    expect(result.current.visibleRail).toBeNull();
    expect(haptics.hapticSelection).toHaveBeenCalledTimes(3);
  });

  it('reads an open rail as closed once its capsule is unpinned', () => {
    const { result, rerender } = renderSurfaces();
    act(() => result.current.handleToggleRail('grade'));
    pins.pinned = new Set(['angle']);
    rerender({ userId: 'climber-1', filters: DEFAULT_LOGBOOK_FILTERS, isPinned, changeFilters });
    expect(result.current.visibleRail).toBeNull();
  });

  it('opens the sheet at the top from Filters and at When from "Custom…", closing the rail', () => {
    const { result } = renderSurfaces();
    act(() => result.current.handleToggleRail('grade'));
    act(() => result.current.handleOpenFilters());
    expect(result.current).toMatchObject({ filterSheetOpen: true, sheetSection: undefined, visibleRail: null });
    act(() => result.current.handleCloseFilters());
    expect(result.current.filterSheetOpen).toBe(false);

    act(() => result.current.handleToggleRail('angle'));
    act(() => result.current.handleOpenCustomDates());
    expect(result.current).toMatchObject({ filterSheetOpen: true, sheetSection: 'when', visibleRail: null });
  });

  it('pushes the setter picker with the current board scope and picks', () => {
    const filters: LogbookFilterState = {
      ...DEFAULT_LOGBOOK_FILTERS,
      boardType: 'kilter',
      layoutIds: [1],
      setterUsernames: ['alex'],
    };
    const { result } = renderSurfaces({ filters });
    const beforePush = vi.fn();
    let pushed = false;
    act(() => {
      pushed = result.current.handleOpenSetters(beforePush);
    });
    expect(pushed).toBe(true);
    expect(beforePush).toHaveBeenCalledTimes(1);
    expect(router.push).toHaveBeenCalledWith({
      pathname: '/users/[userId]/logbook-setters',
      params: expect.objectContaining({
        userId: 'climber-1',
        setters: '["alex"]',
        boardType: 'kilter',
        layoutIds: '[1]',
      }),
    });
  });

  it('refuses the push without a climber, before the sheet suspends', () => {
    const { result } = renderSurfaces({ userId: undefined });
    const beforePush = vi.fn();
    expect(result.current.handleOpenSetters(beforePush)).toBe(false);
    expect(beforePush).not.toHaveBeenCalled();
    expect(router.push).not.toHaveBeenCalled();
  });

  it('pushes one picker at a time, and lets go of a push that never landed after 1.5 s', () => {
    const { result } = renderSurfaces();
    act(() => {
      result.current.handleOpenSetters();
      result.current.handleOpenSetters();
    });
    expect(router.push).toHaveBeenCalledTimes(1);
    act(() => {
      vi.advanceTimersByTime(1500);
    });
    act(() => {
      result.current.handleOpenSetters();
    });
    expect(router.push).toHaveBeenCalledTimes(2);
  });

  it('takes back only its own picks, tracked from the setter picker, and only when they changed', () => {
    const { result } = renderSurfaces();
    act(() => {
      result.current.handleOpenSetters();
    });
    const { handoffId } = pushedParams();

    act(() => emitLogbookSetterSelection({ handoffId: 'someone-else', setterUsernames: ['nope'], apply: false }));
    expect(changeFilters).not.toHaveBeenCalled();

    // Unchanged picks (none before, none now) commit nothing but free the push.
    act(() => emitLogbookSetterSelection({ handoffId, setterUsernames: [], apply: false }));
    expect(changeFilters).not.toHaveBeenCalled();
    act(() => {
      result.current.handleOpenSetters();
    });
    expect(router.push).toHaveBeenCalledTimes(2);

    act(() => emitLogbookSetterSelection({ handoffId, setterUsernames: ['alex'], apply: false }));
    expect(changeFilters).toHaveBeenCalledExactlyOnceWith({ setterUsernames: ['alex'] }, 'setter_picker');
  });

  it('closes a suspended sheet when the picker asks to show results', () => {
    const { result } = renderSurfaces();
    act(() => result.current.handleOpenFilters());
    act(() => {
      result.current.handleOpenSetters();
    });
    act(() => emitLogbookSetterSelection({ handoffId: pushedParams().handoffId, setterUsernames: [], apply: false }));
    expect(result.current.filterSheetOpen).toBe(true);
    act(() => emitLogbookSetterSelection({ handoffId: pushedParams().handoffId, setterUsernames: [], apply: true }));
    expect(result.current.filterSheetOpen).toBe(false);
  });

  it('keeps its openers across re-renders', () => {
    const { result, rerender } = renderSurfaces();
    const first = result.current;
    act(() => result.current.handleToggleRail('grade'));
    rerender({
      userId: 'climber-1',
      filters: { ...DEFAULT_LOGBOOK_FILTERS, benchmarkOnly: true },
      isPinned,
      changeFilters,
    });
    for (const opener of [
      'handleToggleRail',
      'handleOpenFilters',
      'handleOpenCustomDates',
      'handleCloseFilters',
      'handleOpenSetters',
    ] as const) {
      expect(result.current[opener]).toBe(first[opener]);
    }
  });
});
