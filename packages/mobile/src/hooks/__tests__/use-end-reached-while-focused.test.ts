// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const tab = vi.hoisted(() => ({ focused: true, focusEffect: undefined as (() => void) | undefined }));
vi.mock('expo-router', async () => {
  const { useEffect } = await import('react');
  const navigation = { isFocused: () => tab.focused };
  return {
    useNavigation: () => navigation,
    useFocusEffect: (effect: () => void) => {
      tab.focusEffect = effect;
      useEffect(() => (tab.focused ? effect() : undefined), [effect]);
    },
  };
});
import { useEndReachedWhileFocused } from '../use-end-reached-while-focused';

function setup() {
  const loadNextPage = vi.fn();
  const screen = renderHook(({ load }) => useEndReachedWhileFocused(load), { initialProps: { load: loadNextPage } });
  return { ...screen, loadNextPage };
}

function showTab() {
  tab.focused = true;
  act(() => tab.focusEffect?.());
}

describe('useEndReachedWhileFocused', () => {
  beforeEach(() => {
    tab.focused = true;
  });

  it('loads a page each time the end is reached on a visible list', () => {
    const { result, loadNextPage } = setup();
    expect(loadNextPage).not.toHaveBeenCalled();
    act(() => result.current());
    act(() => result.current());
    expect(loadNextPage).toHaveBeenCalledTimes(2);
  });

  it('loads nothing while hidden, then one page on return, however often the end was reported', () => {
    const { result, loadNextPage } = setup();
    tab.focused = false;
    act(() => {
      result.current();
      result.current();
      result.current();
    });
    expect(loadNextPage).not.toHaveBeenCalled();
    showTab();
    expect(loadNextPage).toHaveBeenCalledOnce();
    showTab();
    expect(loadNextPage).toHaveBeenCalledOnce();
  });

  it('loads nothing on return when the end was not reached while hidden', () => {
    const { loadNextPage } = setup();
    tab.focused = false;
    showTab();
    expect(loadNextPage).not.toHaveBeenCalled();
  });

  it('returns with the newest loader and keeps one stable handler', () => {
    const { result, rerender, loadNextPage } = setup();
    const handler = result.current;
    tab.focused = false;
    act(() => result.current());
    const newerLoad = vi.fn();
    rerender({ load: newerLoad });
    showTab();
    expect(newerLoad).toHaveBeenCalledOnce();
    expect(loadNextPage).not.toHaveBeenCalled();
    expect(result.current).toBe(handler);
  });
});
