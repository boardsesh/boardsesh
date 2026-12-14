// @vitest-environment jsdom
// The recap story's navigation rules and its page clock, with fake timers: auto-advance, a hold
// that keeps the time left, the pause a screen reader or the background sets, and the last page
// that stays.
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { initialRecapPlayerState, recapPlayerReducer } from '../recap-player-state';
import { RECAP_PAGE_MS, useRecapPlayer } from '../use-recap-player';

describe('recapPlayerReducer', () => {
  const start = initialRecapPlayerState({ pageCount: 3 });

  it('opens on the first page with one page seen', () => {
    expect(start).toMatchObject({ index: 0, viewed: 1, completed: false, held: false });
  });

  it('moves on, counts the pages seen, and completes on the last page', () => {
    const second = recapPlayerReducer(start, { type: 'next' });
    const last = recapPlayerReducer(second, { type: 'pageEnded' });
    expect(second).toMatchObject({ index: 1, viewed: 2, completed: false });
    expect(last).toMatchObject({ index: 2, viewed: 3, completed: true });
    // The story never closes itself: Next on the last page stays put.
    expect(recapPlayerReducer(last, { type: 'next' })).toBe(last);
  });

  it('goes back without forgetting how far the climber got', () => {
    const last = recapPlayerReducer(recapPlayerReducer(start, { type: 'next' }), { type: 'next' });
    const back = recapPlayerReducer(last, { type: 'back' });
    expect(back).toMatchObject({ index: 1, viewed: 3, completed: true });
  });

  it('starts the first page over on Back', () => {
    const again = recapPlayerReducer(start, { type: 'back' });
    expect(again.index).toBe(0);
    expect(again.pageGeneration).toBe(start.pageGeneration + 1);
  });

  it('holds and releases without a new page', () => {
    const held = recapPlayerReducer(start, { type: 'hold' });
    expect(held.held).toBe(true);
    expect(recapPlayerReducer(held, { type: 'hold' })).toBe(held);
    expect(recapPlayerReducer(held, { type: 'release' })).toMatchObject({ held: false, pageGeneration: 0 });
  });

  it('clamps an initial page into the arc', () => {
    expect(initialRecapPlayerState({ pageCount: 3, initialIndex: 9 })).toMatchObject({ index: 2, completed: true });
  });
});

describe('useRecapPlayer', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('moves on every five seconds and stays on the last page', () => {
    const { result } = renderHook(() => useRecapPlayer({ pageCount: 3, paused: false }));
    expect(result.current.clock).toMatchObject({ running: true, fraction: 0, remainingMs: RECAP_PAGE_MS });

    act(() => {
      vi.advanceTimersByTime(RECAP_PAGE_MS);
    });
    expect(result.current.state.index).toBe(1);
    act(() => {
      vi.advanceTimersByTime(RECAP_PAGE_MS);
    });
    expect(result.current.state).toMatchObject({ index: 2, completed: true });
    act(() => {
      vi.advanceTimersByTime(RECAP_PAGE_MS * 3);
    });
    expect(result.current.state.index).toBe(2);
  });

  it('keeps the time left across a hold', () => {
    const { result } = renderHook(() => useRecapPlayer({ pageCount: 3, paused: false }));
    act(() => {
      vi.advanceTimersByTime(2000);
    });
    act(() => result.current.hold());
    expect(result.current.clock).toMatchObject({ running: false, fraction: 0.4, remainingMs: 3000 });

    act(() => {
      vi.advanceTimersByTime(60_000);
    });
    expect(result.current.state.index).toBe(0);

    act(() => result.current.release());
    expect(result.current.clock).toMatchObject({ running: true, remainingMs: 3000 });
    act(() => {
      vi.advanceTimersByTime(2999);
    });
    expect(result.current.state.index).toBe(0);
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(result.current.state.index).toBe(1);
  });

  it('never moves on by itself while a screen reader runs, but the next action still does', () => {
    const { result } = renderHook(() => useRecapPlayer({ pageCount: 3, paused: true }));
    act(() => {
      vi.advanceTimersByTime(RECAP_PAGE_MS * 4);
    });
    expect(result.current.state.index).toBe(0);
    expect(result.current.clock.running).toBe(false);

    act(() => result.current.next());
    expect(result.current.state.index).toBe(1);
  });

  it('resumes where it stopped when the pause lifts (back from the background)', () => {
    const { result, rerender } = renderHook(({ paused }) => useRecapPlayer({ pageCount: 2, paused }), {
      initialProps: { paused: false },
    });
    act(() => {
      vi.advanceTimersByTime(4000);
    });
    rerender({ paused: true });
    act(() => {
      vi.advanceTimersByTime(30_000);
    });
    rerender({ paused: false });
    expect(result.current.clock.remainingMs).toBe(1000);
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(result.current.state.index).toBe(1);
  });

  it('gives a page turned by hand its full time', () => {
    const { result } = renderHook(() => useRecapPlayer({ pageCount: 3, paused: false }));
    act(() => {
      vi.advanceTimersByTime(4500);
    });
    act(() => result.current.next());
    expect(result.current.clock).toMatchObject({ fraction: 0, remainingMs: RECAP_PAGE_MS });
    act(() => {
      vi.advanceTimersByTime(RECAP_PAGE_MS - 1);
    });
    expect(result.current.state.index).toBe(1);
  });
});
