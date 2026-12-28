// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Handler = (event: Record<string, number>, isDone?: boolean) => void;
type Recorded = { kind: string; handlers: Record<string, Handler> };
const { touch } = vi.hoisted(() => ({
  touch: { given: [] as unknown[], zoom: { value: 1 }, isPinching: { value: false } },
}));

vi.mock('react-native', async () => (await import('../../../video-post/__tests__/fake-native')).reactNative);
vi.mock('react-i18next', async () => (await import('../../../video-post/__tests__/english')).reactI18next);
vi.mock('react-native-svg', () => ({
  default: ({ children }: { children?: ReactNode }) => <svg>{children}</svg>,
  Path: () => null,
}));
vi.mock('react-native-reanimated', async () => {
  const { reanimated } = await import('../../../video-compare/__tests__/fake-reanimated');
  const { Box } = await import('../../../video-post/__tests__/fake-native');
  return {
    ...reanimated,
    default: {
      View: Box,
      createAnimatedComponent:
        () =>
        ({ animatedProps, stroke, opacity }: { animatedProps: { d: string }; stroke: string; opacity: number }) => (
          <path d={animatedProps.d} stroke={stroke} opacity={opacity} data-testid="rings" />
        ),
    },
    useAnimatedProps: <Props,>(props: () => Props) => props(),
  };
});
vi.mock('react-native-gesture-handler', () => {
  const make = (kind: string) => {
    const recorded: Recorded = { kind, handlers: {} };
    const gesture: unknown = new Proxy(recorded, {
      get: (own, name: string) => {
        if (name in own) {
          return Reflect.get(own, name);
        }
        return (given: Handler) => {
          if (name.startsWith('on')) {
            own.handlers[name] = given;
          }
          return gesture;
        };
      },
    });
    return gesture;
  };
  return {
    Gesture: {
      Pan: () => make('pan'),
      Pinch: () => make('pinch'),
      Rotation: () => make('turn'),
      Tap: () => make('tap'),
      Simultaneous: (...gestures: unknown[]) => gestures,
    },
    GestureDetector: ({ gesture, children }: { gesture: unknown; children: ReactNode }) => {
      touch.given.push(gesture);
      return children;
    },
  };
});
vi.mock('../../../spray-wall/use-spray-photo-viewport', () => {
  const still = { value: 0 };
  const viewport = { panX: still, panY: still, viewportGesture: null, imageTransform: {}, resetViewport: vi.fn() };
  return { useSprayPhotoViewport: () => ({ ...viewport, zoom: touch.zoom, isPinching: touch.isPinching }) };
});

import {
  fitFrame,
  moveLineUp,
  spotsInFrame,
  spotsOf,
  startLineUp,
  zoomedFit,
  type LineUp,
} from '../../../../lib/which-climb/board-line-up';
import { BoardOverVideo, type BoardOverVideoProps } from '../BoardOverVideo';

const holds = Array.from({ length: 25 }, (_none, id) => ({
  id: 1000 + id,
  cx: (id % 5) * 100,
  cy: Math.floor(id / 5) * 100,
  r: 20,
}));
const room = { spots: spotsOf(holds), boardWidth: 400, boardHeight: 400, frameHeight: 1.5 };
const fit = fitFrame(300, 600, 1.5);
const opening = startLineUp(room);
const onLinedUp = vi.fn<(lineUp: LineUp) => void>();
const onHold = vi.fn();

const draw = (changes: Partial<BoardOverVideoProps> = {}) => (
  <BoardOverVideo
    step="lineUp"
    fit={fit}
    holds={holds}
    room={room}
    opening={opening}
    layers={[]}
    label="Your video"
    onLinedUp={onLinedUp}
    onHold={onHold}
    {...changes}
  >
    <i data-testid="video" />
  </BoardOverVideo>
);
/** The gesture of this kind that was given last. The board's own has several, a handle's is by itself. */
const gesture = (kind: string) => (touch.given.flat(3) as (Recorded | null)[]).findLast((own) => own?.kind === kind)!;
const boardMove = (kind: string) =>
  (touch.given.filter(Array.isArray).at(-1) as Recorded[]).find((own) => own.kind === kind)!;
/** Where a hold is on the screen. */
const whereIs = (index: number, zoom = 1) => {
  const [x, y] = spotsInFrame(opening, room.spots).slice(index * 3);
  const { left, top, scale } = zoomedFit(fit, zoom, 0, 0);
  return { x: left + x * scale, y: top + y * scale };
};

beforeEach(() => {
  touch.given = [];
  touch.zoom.value = 1;
  touch.isPinching.value = false;
  vi.clearAllMocks();
});
afterEach(cleanup);

describe('lining the board up', () => {
  it('has a handle for each corner, and rings over the video', () => {
    render(draw());
    expect(screen.getAllByTestId('line-up-handle')).toHaveLength(4);
    expect(screen.getAllByTestId('rings')[0].getAttribute('d')).toMatch(/^M/);
    expect(screen.getByLabelText('Your video')).toBeTruthy();
  });

  it('moves the board with one finger, and tells where it ended up', () => {
    render(draw());
    act(() => {
      boardMove('pan').handlers.onChange({ changeX: 0, changeY: 30 });
      boardMove('pan').handlers.onEnd({});
    });
    const [[lineUp]] = onLinedUp.mock.calls;
    const [x, y] = spotsInFrame(opening, room.spots);
    const [movedX, movedY] = spotsInFrame(lineUp, room.spots);
    expect(movedX).toBeCloseTo(x);
    expect(movedY).toBeCloseTo(y + 30 / fit.scale);
  });

  it('changes the perspective with a handle, and not for a finger that only rests on it', () => {
    render(draw());
    const { onBegin, onUpdate, onFinalize } = gesture('pan').handlers;
    act(() => {
      onBegin({});
      onFinalize({});
    });
    expect(onLinedUp).not.toHaveBeenCalled();
    act(() => {
      onBegin({});
      onUpdate({ translationX: 15, translationY: 0 });
      onFinalize({});
    });
    expect(onLinedUp).toHaveBeenCalledOnce();
  });
});

describe('marking holds', () => {
  const tap = (at: { x: number; y: number }, fingers = 1) =>
    act(() => {
      const { onBegin, onTouchesDown, onEnd } = gesture('tap').handlers;
      onBegin({});
      onTouchesDown({ numberOfTouches: fingers });
      onEnd(at, true);
    });

  it('marks the hold under the finger, also when they zoomed in', () => {
    render(draw({ step: 'mark' }));
    expect(screen.queryByTestId('line-up-handle')).toBeNull();
    tap(whereIs(7));
    expect(onHold).toHaveBeenLastCalledWith(1007);
    touch.zoom.value = 3;
    tap(whereIs(13, 3));
    expect(onHold).toHaveBeenLastCalledWith(1013);
  });

  it('does not take a quick pinch for a tap', () => {
    render(draw({ step: 'mark' }));
    tap(whereIs(7), 2);
    touch.isPinching.value = true;
    tap(whereIs(7));
    expect(onHold).not.toHaveBeenCalled();
  });

  it('does nothing for a tap next to the board', () => {
    render(draw({ step: 'mark' }));
    tap({ x: 2, y: 2 });
    expect(onHold).not.toHaveBeenCalled();
  });

  it('draws the marks in their own colour over the others', () => {
    render(draw({ step: 'mark', layers: [{ key: 'ANY', color: '#123456', isExcluded: false, spots: [0, 0, 20] }] }));
    expect(screen.getAllByTestId('rings').at(-1)?.getAttribute('stroke')).toBe('#123456');
  });

  it('puts the board where it is told to when another one takes its place', () => {
    const { rerender } = render(draw({ step: 'mark' }));
    const [, first, , , , , , , , , , , , , , , below] = spotsInFrame(opening, room.spots);
    const step = { across: 0, down: below - first, scale: 1, turn: 0, x: 0, y: 0 };
    rerender(draw({ step: 'mark', opening: moveLineUp(opening, step, room.frameHeight) }));
    // Everything went down by one row, so the hold above is there now.
    tap(whereIs(7));
    expect(onHold).toHaveBeenLastCalledWith(1002);
  });
});
