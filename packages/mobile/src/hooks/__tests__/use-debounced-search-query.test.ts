// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SEARCH_QUERY_DEBOUNCE_MS, useDebouncedSearchQuery } from '../use-debounced-search-query';

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('useDebouncedSearchQuery', () => {
  it('holds the text back until typing pauses, then releases the last text once', () => {
    const { result, rerender } = renderHook(({ text }) => useDebouncedSearchQuery(text), {
      initialProps: { text: 'wa' },
    });
    expect(result.current.searchIsDebouncing).toBe(true);
    expect(result.current.canUseSearchQuery).toBe(false);

    act(() => {
      vi.advanceTimersByTime(SEARCH_QUERY_DEBOUNCE_MS - 50);
    });
    rerender({ text: 'warm ' });
    act(() => {
      vi.advanceTimersByTime(SEARCH_QUERY_DEBOUNCE_MS - 50);
    });
    // Each keystroke restarts the wait.
    expect(result.current.debouncedSearchQuery).toBe('');

    act(() => {
      vi.advanceTimersByTime(50);
    });
    expect(result.current.debouncedSearchQuery).toBe('warm');
    expect(result.current.canUseSearchQuery).toBe(true);
    expect(result.current.searchIsDebouncing).toBe(false);
  });

  it('clears at once when the text gets too short', () => {
    const { result, rerender } = renderHook(({ text }) => useDebouncedSearchQuery(text), {
      initialProps: { text: 'warm' },
    });
    act(() => {
      vi.advanceTimersByTime(SEARCH_QUERY_DEBOUNCE_MS);
    });
    expect(result.current.debouncedSearchQuery).toBe('warm');
    rerender({ text: 'w' });
    expect(result.current.debouncedSearchQuery).toBe('');
    expect(result.current.searchIsDebouncing).toBe(false);
    expect(result.current.canUseSearchQuery).toBe(false);
  });
});
