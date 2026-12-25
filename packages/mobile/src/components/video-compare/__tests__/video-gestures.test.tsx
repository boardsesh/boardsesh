// @vitest-environment jsdom
import { cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GHOST_AT_REST, type GhostPlacement } from '@boardsesh/video-compare';

type Finger = Partial<Record<string, number>>;
type Handlers = Record<string, (event: Finger, moved?: boolean) => void>;
const { fingers, settings, ticks } = vi.hoisted(() => ({
  settings: new Map<string, unknown>(),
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
          settings.set(`${name} ${setting}`, given);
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
  settings.clear();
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
  function scrub(stops: number[] = [], gutter = 0, onCutOff?: () => void) {
    const onSeek = vi.fn<(to: number) => void>();
    const onRelease = vi.fn();
    const follow = { value: 0 };
    renderHook(() =>
      useScrub({
        gutter,
        width: 360,
        total: 60,
        stops,
        follow: follow as never,
        onSeek,
        onGrab: () => {},
        onRelease,
        onCutOff,
      }),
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

  it('takes 4 points sideways for a drag, and gives up on none, unless its page turns up and down', () => {
    const offsets = () => ['pan activeOffsetX', 'pan failOffsetY'].map((name) => settings.get(name));
    scrub();
    expect(offsets()).toEqual([[-4, 4], undefined]);
    renderHook(() => useScrub({ yieldsAt: 10, width: 360, total: 60, stops: [], onSeek: () => {} }));
    expect(offsets()).toEqual([
      [-10, 10],
      [-10, 10],
    ]);
  });

  it('counts from where the track starts, not from the edge a thumb can also hold', () => {
    const { onSeek } = scrub([], 16);
    for (const x of [16, 196, 4, 390]) {
      fingers.tap.onEnd({ x });
    }
    expect(onSeek.mock.calls).toEqual([[0], [30], [0], [60]]);
  });

  it('goes to the move a tap is on, and drags past it', () => {
    const onMark = vi.fn<(index: number) => void>();
    const onSeek = vi.fn<(to: number) => void>();
    renderHook(() => useScrub({ width: 360, total: 60, stops: [], marks: [10, 30], onMark, onSeek }));
    fingers.tap.onEnd({ x: 184, y: 10 });
    expect(onMark).toHaveBeenLastCalledWith(1);
    expect(onSeek).not.toHaveBeenCalled();
    fingers.pan.onStart({ x: 184 });
    expect(onSeek.mock.lastCall?.[0]).toBeCloseTo(184 / 6);
    fingers.tap.onEnd({ x: 240, y: 10 });
    expect(onSeek).toHaveBeenLastCalledWith(40);
    // Below the pins it is that spot in this one video.
    fingers.tap.onEnd({ x: 180, y: 40 });
    expect(onSeek).toHaveBeenLastCalledWith(30);
    expect(onMark).toHaveBeenCalledOnce();
  });

  it('lets go when the phone takes the touch away', () => {
    const { onRelease } = scrub();
    fingers.pan.onStart({ x: 60 });
    fingers.pan.onFinalize({}, false);
    expect(onRelease).toHaveBeenCalledOnce();
  });

  it('lets go only of what it took hold of', () => {
    const { onRelease } = scrub();
    fingers.pan.onFinalize({}, false);
    expect(onRelease).not.toHaveBeenCalled();
  });

  it('says so instead, to whoever asks, when the phone takes a drag away', () => {
    const cutOff = vi.fn();
    const { onSeek, onRelease } = scrub([], 0, cutOff);
    fingers.pan.onStart({ x: 60 });
    fingers.pan.onEnd({ x: 120 });
    fingers.pan.onFinalize({}, false);
    expect(onSeek.mock.calls).toEqual([[10], [20]]);
    expect(onRelease).not.toHaveBeenCalled();
    expect(cutOff).toHaveBeenCalledOnce();
    fingers.pan.onStart({ x: 60 });
    fingers.pan.onEnd({ x: 120 });
    fingers.pan.onFinalize({}, true);
    expect(onRelease).toHaveBeenCalledOnce();
    expect(cutOff).toHaveBeenCalledOnce();
  });
});

describe('usePlaceGhost', () => {
  const frame = { left: 0, top: 0, width: 300, height: 500 };
  function place(from: GhostPlacement = GHOST_AT_REST) {
    const ghost = { value: from };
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
    // And again at the end: lining up halfway left the rest of the drag out.
    fingers.pan.onEnd({});
    expect(onPlace.mock.calls).toEqual([[GHOST_AT_REST], [ghost.value]]);
  });

  it.each([
    ['a turn', 'turn', 'pinch'],
    ['a pinch', 'pinch', 'turn'],
  ] as const)('keeps one spot under both fingers when %s starts first', (_name, first, second) => {
    const { ghost, onPlace } = place();
    const around = { focalX: 230, focalY: 116, anchorX: 230, anchorY: 116 };
    fingers[first].onStart(around);
    // Two fingers that never drag have moved it just as much.
    expect(onPlace).toHaveBeenCalledOnce();
    fingers.turn.onUpdate({ rotation: Math.PI / 12 });
    const before = ghost.value;
    // The other one notices the fingers later, a little further on.
    fingers[second].onStart({ focalX: 250, focalY: 90, anchorX: 250, anchorY: 90 });
    expect(ghost.value).toEqual(before);
    const { turn: turned } = before;
    expect(turned).toBeCloseTo(15);
    expect(before).toEqual(ghostAfter(frame, GHOST_AT_REST, { ...NO_TOUCH, turned, focus: { x: 230, y: 116 } }));
  });

  it('goes on from where the last touch left the ghost', () => {
    const { ghost } = place({ x: 0.2, y: -0.1, scale: 1.5, turn: 20 });
    fingers.pan.onUpdate({ translationX: 30, translationY: 50 });
    expect(ghost.value).toMatchObject({ scale: 1.5, turn: 20 });
    expect([ghost.value.x, ghost.value.y]).toEqual([expect.closeTo(0.3), expect.closeTo(0)]);
    fingers.pan.onBegin({});
    fingers.pan.onUpdate({ translationX: 30, translationY: 0 });
    expect(ghost.value.x).toBeCloseTo(0.4);
  });

  it('grows around the fingers, also when one of them dragged it there first', () => {
    const { ghost } = place();
    fingers.pan.onUpdate({ translationX: 60, translationY: 0 });
    // The middle of the ghost is under the fingers now, so it grows without going anywhere.
    fingers.pinch.onStart({ focalX: 210, focalY: 250 });
    fingers.pinch.onUpdate({ scale: 1.5 });
    expect(ghost.value.scale).toBeCloseTo(1.5);
    expect([ghost.value.x, ghost.value.y]).toEqual([expect.closeTo(0.2), expect.closeTo(0)]);
  });
});
