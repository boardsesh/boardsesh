// @vitest-environment jsdom
import { MOVES, spots, start } from './line-up-harness';
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Handlers = Record<string, (event: Partial<Record<string, number>>) => void>;
const { pans } = vi.hoisted(() => ({ pans: { last: {} as Handlers } }));
vi.mock('react-native-gesture-handler', () => {
  const gesture = (isPan: boolean) => () => {
    const handlers: Handlers = {};
    if (isPan) {
      pans.last = handlers;
    }
    const chain: object = new Proxy(
      {},
      {
        get: (_target, setting: string) => (given: unknown) => {
          if (typeof given === 'function') {
            handlers[setting] = given as Handlers[string];
          }
          return chain;
        },
      },
    );
    return chain;
  };
  return { Gesture: { Pan: gesture(true), Tap: gesture(false), Race: () => null } };
});
vi.mock('../../../hooks/use-reduce-motion', () => ({ useReduceMotion: () => false }));

import { SEEK_EVERY_MS } from '../use-scrub';
import { SECOND, useStripPan } from '../use-strip-pan';

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

/** The step with the strip of the second video on it. */
function step() {
  const lining = start(MOVES);
  lining.open();
  const { lineUp } = lining;
  const { result, rerender } = renderHook(() => {
    const { at, onStrip, seek, onHold } = lineUp();
    return useStripPan({
      width: 300,
      at: at.b,
      onStrip: onStrip.b,
      last: 19.9,
      frame: 0.1,
      marks: [],
      onMark: () => {},
      onSeek: seek.b,
      onHold: onHold.b,
    });
  });
  const drag = (...moves: number[]) =>
    act(() => {
      pans.last.onBegin({});
      pans.last.onStart({ translationX: -4 });
      moves.forEach((translationX) => {
        pans.last.onUpdate({ translationX });
        rerender();
      });
    });
  return { ...lining, spot: result.current.spot, rerender, drag };
}

describe('a strip that is still moving', () => {
  it.each([
    ['a number was tapped', (at: ReturnType<typeof step>) => at.lineUp().goToMove(1), 10],
    ['the scrubber was moved', (at: ReturnType<typeof step>) => at.lineUp().seekBoth(15), 15],
  ])('goes along when %s, and does not seek after that', (_what, take, to) => {
    const strip = step();
    strip.drag(-64, -124, -184);
    act(() => {
      take(strip);
      // Its next seek is due before anything is drawn again.
      vi.advanceTimersByTime(SEEK_EVERY_MS * 2);
    });
    strip.rerender();
    act(() => pans.last.onFinalize({}));
    expect(spots()).toEqual([to, to]);
    expect(strip.lineUp()).toMatchObject({ at: { a: to, b: to }, isHeld: false, changed: false });
    expect(strip.spot.value).toBe(to * SECOND);
  });

  it('ends on the frame that was lined up', () => {
    const strip = step();
    strip.drag(-64, -124, -184);
    strip.save();
    act(() => {
      vi.advanceTimersByTime(SEEK_EVERY_MS * 2);
    });
    strip.rerender();
    const { b } = strip.lineUp().at;
    expect([spots()[1], strip.spot.value / SECOND]).toEqual([b, expect.closeTo(b)]);
    expect(strip.lineUp()).toMatchObject({ isHeld: false, changed: false });
  });
});
