// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { COMP_CALL_VISIBLE_MS, buildCompScreenModel } from '@boardsesh/kiosk';
import { buildCompScreenFixture } from '@boardsesh/kiosk/comp-fixtures';
import {
  STORY_COMP_BREAK,
  STORY_COMP_FINISHED,
  STORY_COMP_LIVE,
  STORY_COMP_UPCOMING,
  STORY_SERVER_NOW_MS,
} from '../../../dev/fixtures/comp-live';
import { asCompScreenSnapshot, useCompScreenModel, wallDisplayCompModel } from '../comp-screen-model';

const callAt = Date.parse(STORY_COMP_LIVE.lastCall?.at ?? '');

afterEach(() => {
  vi.useRealTimers();
});

describe('the app’s snapshot in the kiosk model', () => {
  it('builds the state the app’s own snapshots are in', () => {
    const live = buildCompScreenModel(asCompScreenSnapshot(STORY_COMP_LIVE), STORY_SERVER_NOW_MS);
    expect(live).toMatchObject({
      kind: 'climb_live',
      climbIsLive: true,
      upNow: { entrant: { screenName: 'Sam Okafor' } },
    });
    expect(buildCompScreenModel(asCompScreenSnapshot(STORY_COMP_BREAK), STORY_SERVER_NOW_MS)?.kind).toBe('break');
    expect(buildCompScreenModel(asCompScreenSnapshot(STORY_COMP_FINISHED), STORY_SERVER_NOW_MS)?.kind).toBe(
      'comp_finished',
    );
  });
});

describe('wallDisplayCompModel', () => {
  it('leaves the wall alone until a category starts, then takes every state to the last results', () => {
    expect(wallDisplayCompModel(null)).toBeNull();
    const upcoming = buildCompScreenModel(asCompScreenSnapshot(STORY_COMP_UPCOMING), STORY_SERVER_NOW_MS);
    expect(wallDisplayCompModel(upcoming)).toBeNull();
    for (const name of ['lead-up', 'doors-open'] as const) {
      const { snapshot, now } = buildCompScreenFixture(name);
      expect(wallDisplayCompModel(buildCompScreenModel(snapshot, now))).toBeNull();
    }
    for (const name of ['category-starting', 'climb-live', 'break', 'category-finished', 'comp-finished'] as const) {
      const { snapshot, now } = buildCompScreenFixture(name);
      const model = buildCompScreenModel(snapshot, now);
      expect(wallDisplayCompModel(model)).toBe(model);
    }
  });
});

describe('useCompScreenModel', () => {
  it('drops a call when its six seconds run out, without a new snapshot', () => {
    vi.useFakeTimers();
    let serverMs = callAt + 1_000;
    const serverNow = () => serverMs;
    const { result } = renderHook(() => useCompScreenModel(STORY_COMP_LIVE, serverNow));
    expect(result.current).toMatchObject({ kind: 'climb_live', call: { kind: 'life_lost' } });

    serverMs = callAt + COMP_CALL_VISIBLE_MS + 50;
    act(() => {
      vi.advanceTimersByTime(COMP_CALL_VISIBLE_MS);
    });
    expect(result.current).toMatchObject({ kind: 'climb_live', call: null });
  });

  it('builds nothing without a snapshot', () => {
    const { result } = renderHook(() => useCompScreenModel(null, () => STORY_SERVER_NOW_MS));
    expect(result.current).toBeNull();
  });
});
