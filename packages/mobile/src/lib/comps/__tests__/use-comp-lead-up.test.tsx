// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import type { BoardUpcomingComp } from '@boardsesh/graphql/operations';
import { storyUpcomingComp, STORY_SERVER_NOW_MS } from '../../../dev/fixtures/comp-live';

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

const state = vi.hoisted(() => ({
  enabled: true,
  upcoming: null as BoardUpcomingComp | null,
  serverNowMs: 0,
  hidden: new Set<string>(),
  watchedBoard: undefined as string | null | undefined,
}));

vi.mock('../use-gym-comps-enabled', () => ({ useGymCompsEnabled: () => state.enabled }));
vi.mock('../../graphql/use-active-board', () => ({ useActiveBoard: () => ({ data: { uuid: 'board-1' } }) }));
const serverNow = () => state.serverNowMs;
vi.mock('../use-board-upcoming-comp', () => ({
  useBoardUpcomingComp: (boardUuid: string | null) => {
    state.watchedBoard = boardUuid;
    return state.enabled ? state.upcoming : null;
  },
}));
// Read for the server's clock only: never a stream of its own.
vi.mock('../use-comp-snapshots', () => ({
  useBoardComp: (_boardUuid: string | null, options: { enabled: boolean }) => {
    expect(options.enabled).toBe(false);
    return { snapshot: null, serverNow };
  },
}));
vi.mock('../comp-lead-up-dismissals', () => ({
  useCompLeadUpHidden: (key: string | null) => ({ hidden: key !== null && state.hidden.has(key), hide: () => {} }),
}));

import { useActiveBoardCompLeadUp } from '../use-comp-lead-up';

beforeEach(() => {
  vi.useFakeTimers();
  state.enabled = true;
  state.hidden = new Set();
  state.serverNowMs = STORY_SERVER_NOW_MS;
  // The phone's own clock is two days behind the server's: the capsule must follow the server.
  vi.setSystemTime(STORY_SERVER_NOW_MS - 2 * DAY);
});

afterEach(() => {
  vi.useRealTimers();
});

describe('useActiveBoardCompLeadUp', () => {
  it('reads the stage on the server clock, not the phone clock', () => {
    // An hour late on the server's clock is "today" in every time zone; on the
    // phone's it would be 47 hours out, a later day.
    state.upcoming = storyUpcomingComp(new Date(STORY_SERVER_NOW_MS - HOUR).toISOString());
    const { result } = renderHook(() => useActiveBoardCompLeadUp());
    expect(result.current?.leadUp.stage).toBe('today');
  });

  it('turns up at midnight 6 days out on the next minute check, without a reload', () => {
    // Local times, so the calendar day flips in every time zone: 30 seconds to
    // midnight the start is 7 days away (the same weekday, so hidden), and on
    // the next check it is 6.
    state.serverNowMs = new Date(2027, 0, 16, 23, 59, 30).getTime();
    state.upcoming = storyUpcomingComp(new Date(2027, 0, 23, 9, 0).toISOString());
    const { result } = renderHook(() => useActiveBoardCompLeadUp());
    expect(result.current).toBeNull();
    act(() => {
      state.serverNowMs += 60_000;
      vi.advanceTimersByTime(60_000);
    });
    expect(result.current?.leadUp.stage).toBe('week');
  });

  it('is null once the climber hides that stage, and comes back on the next', () => {
    state.upcoming = storyUpcomingComp(new Date(STORY_SERVER_NOW_MS + 3 * DAY).toISOString());
    state.hidden.add(`${state.upcoming.uuid}:week`);
    const { result, rerender } = renderHook(() => useActiveBoardCompLeadUp());
    expect(result.current).toBeNull();
    state.upcoming = { ...state.upcoming, status: 'live' };
    rerender();
    expect(result.current?.leadUp.stage).toBe('live');
  });

  it('asks for nothing with the flag off', () => {
    state.enabled = false;
    state.upcoming = storyUpcomingComp(new Date(STORY_SERVER_NOW_MS + HOUR).toISOString());
    const { result } = renderHook(() => useActiveBoardCompLeadUp());
    expect(result.current).toBeNull();
    expect(state.watchedBoard).toBeNull();
  });
});
