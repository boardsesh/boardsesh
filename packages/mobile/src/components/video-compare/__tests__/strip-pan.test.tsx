// @vitest-environment jsdom
import { cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Handlers = Record<string, (event: Partial<Record<string, number>>) => void>;
type Coast = { velocity: number; clamp: [number, number]; done: (finished: boolean) => void };
const { fingers, coast, phone } = vi.hoisted(() => ({
  fingers: {} as Record<'pan' | 'tap', Handlers>,
  coast: { last: null as Coast | null },
  phone: { stillness: false },
}));

vi.mock('react-native-gesture-handler', () => {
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
  return { Gesture: { Pan: gesture('pan'), Tap: gesture('tap'), Race: () => null } };
});
vi.mock('react-native-reanimated', async () => ({
  ...(await import('./fake-reanimated')).reanimated,
  cancelAnimation: () => {
    coast.last?.done(false);
    coast.last = null;
  },
  /** Stands still until the test moves it on. */
  withDecay: ({ velocity, clamp }: Omit<Coast, 'done'>, done: Coast['done']) => {
    coast.last = { velocity, clamp, done };
    return coastsFrom.spot;
  },
}));
vi.mock('../../../lib/haptics', () => ({ hapticSelection: () => {} }));
vi.mock('../../../hooks/use-reduce-motion', () => ({ useReduceMotion: () => phone.stillness }));

import { SEEK_EVERY_MS } from '../use-scrub';
import { SECOND, useStripPan } from '../use-strip-pan';

const coastsFrom = { spot: 0 };
const FRAME = 0.1;
/** The middle of a frame of a tenth. */
const mid = (at: number) => expect.closeTo(at + FRAME / 2, 5);

function strip(first = 10) {
  const seen = { at: first, stops: 0 };
  const onSeek = vi.fn<(to: number) => void>();
  const onHold = vi.fn<(isHeld: boolean) => void>();
  const onMark = vi.fn<(index: number) => void>();
  const marks = [10, 12];
  const { result, rerender, unmount } = renderHook(() =>
    useStripPan({ ...seen, width: 300, last: 19.9, frame: FRAME, marks, onMark, onSeek, onHold }),
  );
  const { spot } = result.current;
  /** The strip looks at where it is once a frame. */
  const drawn = () => rerender();
  const update = (next: Partial<typeof seen>) => {
    Object.assign(seen, next);
    rerender();
  };
  const drag = (...moves: number[]) => {
    fingers.pan.onBegin({});
    // Four points went by before it was a drag.
    fingers.pan.onStart({ translationX: moves[0] < 0 ? -4 : 4 });
    moves.forEach((translationX) => {
      fingers.pan.onUpdate({ translationX });
      drawn();
    });
  };
  const lift = (velocityX = 0) => {
    coastsFrom.spot = spot.value;
    fingers.pan.onEnd({ velocityX });
    fingers.pan.onFinalize({});
    drawn();
  };
  return { result, spot, onSeek, onHold, onMark, update, drag, lift, drawn, unmount };
}
const seeks = (onSeek: { mock: { calls: number[][] } }) => onSeek.mock.calls.map(([to]) => to);

beforeEach(() => {
  vi.useFakeTimers();
  coast.last = null;
  phone.stillness = false;
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('dragging a strip', () => {
  it('goes on from where it was, a second for every sixty points', () => {
    const { spot, onSeek, onHold, drag, lift } = strip();
    drag(-4);
    // Nothing jumps to the finger, or by the points it took to notice.
    expect(spot.value).toBe(10 * SECOND);
    drag(-64);
    expect(spot.value).toBe(11 * SECOND);
    lift();
    expect(onSeek).toHaveBeenLastCalledWith(mid(11));
    expect(spot.value).toBeCloseTo(11.05 * SECOND);
    expect(onHold.mock.calls).toEqual([[true], [true], [false]]);
  });

  it('seeks now and then, and always to where the finger came to rest', () => {
    const { onSeek, drag } = strip();
    drag(-16, -28, -40);
    expect(seeks(onSeek)).toEqual([mid(10.2)]);
    vi.advanceTimersByTime(SEEK_EVERY_MS);
    // Still held, and nothing is left behind.
    expect(seeks(onSeek)).toEqual([mid(10.2), mid(10.6)]);
    vi.advanceTimersByTime(SEEK_EVERY_MS * 3);
    expect(onSeek).toHaveBeenCalledTimes(2);
  });

  it('stops at both ends, and turns around there at once', () => {
    const { spot, drag } = strip(1);
    drag(100);
    expect(spot.value).toBe(0);
    fingers.pan.onUpdate({ translationX: 70 });
    expect(spot.value).toBe(30);
  });

  it('settles when the phone takes the touch away', () => {
    const { onSeek, onHold, drag } = strip();
    drag(-64);
    fingers.pan.onFinalize({});
    expect(onSeek).toHaveBeenLastCalledWith(mid(11));
    expect(onHold).toHaveBeenLastCalledWith(false);
  });
});

describe('a flick', () => {
  it('coasts on, and settles on a frame', () => {
    const { spot, onSeek, onHold, drag, lift } = strip();
    drag(-64);
    lift(-600);
    expect(coast.last).toMatchObject({ velocity: 600, clamp: [0, 19.9 * SECOND] });
    expect(onHold).not.toHaveBeenCalledWith(false);
    spot.value = 13.02 * SECOND;
    coast.last?.done(true);
    expect(onSeek).toHaveBeenLastCalledWith(mid(13));
    expect(onHold).toHaveBeenLastCalledWith(false);
  });

  it('does not coast with Reduce Motion, or from a slow finger', () => {
    phone.stillness = true;
    const calm = strip();
    calm.drag(-64);
    calm.lift(-600);
    expect(coast.last).toBeNull();
    phone.stillness = false;
    const slow = strip();
    slow.drag(-64);
    slow.lift(-100);
    expect(coast.last).toBeNull();
    expect(slow.onHold).toHaveBeenLastCalledWith(false);
  });

  it('stops under the next touch, right where it is', () => {
    const { spot, onSeek, onHold, onMark, drag, lift } = strip();
    drag(-64);
    lift(-600);
    spot.value = 12.52 * SECOND;
    fingers.pan.onBegin({});
    fingers.pan.onFinalize({});
    expect(onSeek).toHaveBeenLastCalledWith(mid(12.5));
    // Also on a pin: the touch was for the strip.
    fingers.tap.onEnd({ x: 120, y: 10 });
    expect(onMark).not.toHaveBeenCalled();
    expect(onHold).toHaveBeenLastCalledWith(false);
  });

  it('ends when something else moves the video, and keeps quiet after that', () => {
    const { spot, onSeek, onHold, update, drag, lift } = strip();
    drag(-64);
    lift(-600);
    onSeek.mockClear();
    spot.value = 13 * SECOND;
    update({ at: 5, stops: 1 });
    expect(spot.value).toBe(5 * SECOND);
    expect(onHold).toHaveBeenLastCalledWith(false);
    vi.advanceTimersByTime(1000);
    expect(onSeek).not.toHaveBeenCalled();
    expect(coast.last).toBeNull();
  });

  it('gives way to an arrow', () => {
    const { result, spot, onSeek, onHold, drag, lift } = strip();
    drag(-64);
    lift(-600);
    result.current.goTo(11.5);
    expect(onSeek).toHaveBeenLastCalledWith(11.5);
    expect(spot.value).toBe(11.5 * SECOND);
    expect(onHold).toHaveBeenLastCalledWith(false);
  });
});

describe('a strip nobody holds', () => {
  it('follows the video, and not while a finger is ahead of it', () => {
    const { spot, update, drag, lift } = strip();
    update({ at: 7 });
    expect(spot.value).toBe(7 * SECOND);
    drag(-64);
    update({ at: 7.5 });
    expect(spot.value).toBe(8 * SECOND);
    lift();
    update({ at: 8.05 });
    expect(spot.value).toBeCloseTo(8.05 * SECOND);
  });

  it('goes to the pin under a tap, and nowhere from any other', () => {
    const { onSeek, onMark } = strip();
    // The line is at 150. The second pin is two seconds on.
    fingers.tap.onEnd({ x: 275, y: 10 });
    expect(onMark).toHaveBeenLastCalledWith(1);
    fingers.tap.onEnd({ x: 220, y: 10 });
    fingers.tap.onEnd({ x: 270, y: 45 });
    expect(onMark).toHaveBeenCalledOnce();
    expect(onSeek).not.toHaveBeenCalled();
  });

  it('says nothing once it is gone', () => {
    const { onSeek, drag, unmount } = strip();
    drag(-16, -40);
    unmount();
    onSeek.mockClear();
    vi.advanceTimersByTime(1000);
    expect(onSeek).not.toHaveBeenCalled();
  });
});
