// @vitest-environment jsdom
import { cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GHOST_AT_REST } from '@boardsesh/video-compare';

type Finger = Partial<Record<string, number>>;
type Handlers = Record<string, (event: Finger, moved?: boolean) => void>;
const { fingers, ticks } = vi.hoisted(() => ({
  fingers: {} as Record<'pan' | 'tap' | 'pinch' | 'turn', Handlers>,
  ticks: { count: 0 },
}));

vi.mock('react-native-gesture-handler', () => {
  /** Takes any setting, and keeps the handlers for the test to call. */
  const gesture = (name: keyof typeof fingers) => () => {
    fingers[name] = {};
    const chain: object = new Proxy(
      {},
      {
        get: (_target, setting: string) => (given: unknown) => {
          if (typeof given === 'function') {
            fingers[name][setting] = given as Handlers[string];
          }
          return chain;
        },
      },
    );
    return chain;
  };
  return {
    Gesture: {
      Pan: gesture('pan'),
      Tap: gesture('tap'),
      Pinch: gesture('pinch'),
      Rotation: gesture('turn'),
      Race: () => null,
      Simultaneous: () => null,
    },
  };
});
vi.mock('react-native-reanimated', async () => (await import('./fake-reanimated')).reanimated);
vi.mock('../../../lib/haptics', () => ({
  hapticSelection: () => {
    ticks.count += 1;
  },
}));

import { nearestStop } from '../nearest-stop';
import { ghostAfter, NO_TOUCH } from '../place-ghost';
import { usePlaceGhost } from '../use-place-ghost';
import { useScrub } from '../use-scrub';

beforeEach(() => {
  vi.useFakeTimers();
  ticks.count = 0;
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('nearestStop', () => {
  it('takes the closest stop, not the first one in reach', () => {
    expect(nearestStop([60, 66], 66, 10)).toBe(1);
    expect(nearestStop([60, 66], 61, 10)).toBe(0);
    expect(nearestStop([60, 66], 80, 10)).toBe(-1);
    expect(nearestStop([], 5, 10)).toBe(-1);
  });
});

describe('useScrub', () => {
  function scrub(stops: number[] = []) {
    const onSeek = vi.fn<(to: number) => void>();
    const onRelease = vi.fn();
    const follow = { value: 0 };
    renderHook(() =>
      useScrub({ width: 360, total: 60, stops, follow: follow as never, onSeek, onGrab: () => {}, onRelease }),
    );
    return { onSeek, onRelease, follow };
  }

  it('goes to the dot under the finger when two are close together', () => {
    // A second apart is 6 points here.
    const { onSeek } = scrub([10, 11]);
    fingers.tap.onEnd({ x: 66 });
    expect(onSeek).toHaveBeenLastCalledWith(11);
    expect(ticks.count).toBe(1);
  });

  it('follows every frame of a drag, seeks on some, and always on the last', () => {
    const { onSeek, onRelease, follow } = scrub();
    fingers.pan.onStart({ x: 60 });
    fingers.pan.onUpdate({ x: 90 });
    expect(follow.value).toBe(15);
    expect(onSeek.mock.calls).toEqual([[10]]);
    vi.advanceTimersByTime(60);
    fingers.pan.onUpdate({ x: 120 });
    fingers.pan.onEnd({ x: 999 });
    fingers.pan.onFinalize({}, true);
    expect(onSeek.mock.calls).toEqual([[10], [20], [60]]);
    expect(onRelease).toHaveBeenCalledOnce();
  });

  it('lets go only of what it took hold of', () => {
    const { onRelease } = scrub();
    fingers.pan.onFinalize({}, false);
    expect(onRelease).not.toHaveBeenCalled();
  });
});

describe('usePlaceGhost', () => {
  const frame = { left: 0, top: 0, width: 300, height: 500 };
  function place() {
    const ghost = { value: GHOST_AT_REST };
    const onPlace = vi.fn();
    renderHook(() => usePlaceGhost(frame, ghost as never, onPlace));
    fingers.pan.onBegin({});
    return { ghost, onPlace };
  }

  it('says so when fingers move the ghost, not when they only touch it', () => {
    const { ghost, onPlace } = place();
    expect(onPlace).not.toHaveBeenCalled();
    fingers.pan.onStart({});
    fingers.pan.onUpdate({ translationX: 30, translationY: 0 });
    expect(onPlace).toHaveBeenCalledOnce();
    expect(ghost.value).toMatchObject({ x: 0.1, y: 0 });
  });

  it.each([
    ['a turn', 'turn', 'pinch'],
    ['a pinch', 'pinch', 'turn'],
  ] as const)('keeps one spot under both fingers when %s starts first', (_name, first, second) => {
    const { ghost } = place();
    const around = { focalX: 230, focalY: 116, anchorX: 230, anchorY: 116 };
    fingers[first].onStart(around);
    fingers.turn.onUpdate({ rotation: Math.PI / 12 });
    const before = ghost.value;
    // The other one notices the fingers later, a little further on.
    fingers[second].onStart({ focalX: 250, focalY: 90, anchorX: 250, anchorY: 90 });
    expect(ghost.value).toEqual(before);
    const { turn: turned } = before;
    expect(turned).toBeCloseTo(15);
    expect(before).toEqual(ghostAfter(frame, GHOST_AT_REST, { ...NO_TOUCH, turned, focus: { x: 230, y: 116 } }));
  });
});
