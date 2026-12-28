// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Handler = (event: Record<string, number>, isDone?: boolean) => void;
type Recorded = { kind: string; handlers: Record<string, Handler> };
const { touch } = vi.hoisted(() => ({
  touch: { given: [] as unknown[], zoom: { value: 1 }, isPinching: { value: false }, reset: vi.fn() },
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
  const viewport = { panX: still, panY: still, viewportGesture: null, imageTransform: {}, resetViewport: touch.reset };
  return { useSprayPhotoViewport: () => ({ ...viewport, zoom: touch.zoom, isPinching: touch.isPinching }) };
});

import {
  fitFrame,
  NOT_LINED_UP,
  spotsInFrame,
  spotsOf,
  zoomedFit,
  type LineUp,
} from '../../../../lib/which-climb/board-line-up';
import { BoardOverVideo, type BoardOverVideoProps } from '../BoardOverVideo';
import { EditorLayer } from '../EditorLayer';

const holds = Array.from({ length: 25 }, (_none, id) => ({
  id: 1000 + id,
  cx: (id % 5) * 100,
  cy: Math.floor(id / 5) * 100,
  r: 20,
}));
const spots = spotsOf(holds);
const frameHeight = 1.5;
const fit = fitFrame(300, 600, frameHeight);
const square = (left: number, top: number, side: number): LineUp['board'] => [
  [left, top],
  [left + side, top],
  [left + side, top + side],
  [left, top + side],
];
const lineUp: LineUp = { board: square(0, 0, 400), frame: square(0.1, 0.3, 0.8) };
const firstTwo: LineUp = { board: lineUp.board.slice(0, 2), frame: lineUp.frame.slice(0, 2) };
const onLineUp = vi.fn<(lineUp: LineUp) => void>();
const onSpot = vi.fn();
const onHold = vi.fn();

const draw = (changes: Partial<BoardOverVideoProps> = {}) => (
  <BoardOverVideo
    step="lineUp"
    fit={fit}
    holds={holds}
    frameHeight={frameHeight}
    lineUp={lineUp}
    layers={[]}
    label="Your video"
    onSpot={onSpot}
    onLineUp={onLineUp}
    onHold={onHold}
    {...changes}
  >
    <i data-testid="video" />
  </BoardOverVideo>
);
const all = () => touch.given.flat(3) as (Recorded | null)[];
/** The gesture of this kind that was given last. */
const gesture = (kind: string) => all().findLast((own) => own?.kind === kind)!;
/** A quick touch with this many fingers. */
const tap = (at: { x: number; y: number }, fingers = 1) =>
  act(() => {
    const { onBegin, onTouchesDown, onEnd } = gesture('tap').handlers;
    onBegin({});
    onTouchesDown({ numberOfTouches: fingers });
    onEnd(at, true);
  });
/** Where a hold is on the screen. */
const whereIs = (index: number, zoom = 1) => {
  const [x, y] = spotsInFrame(lineUp, spots).slice(index * 3);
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
  /** The corners that are over the video. */
  const corners = () => screen.getAllByTestId('line-up-handle').filter((own) => !own.getAttribute('aria-hidden'));

  it('has nothing over the video until they tapped the corners', () => {
    const { rerender } = render(draw({ lineUp: NOT_LINED_UP }));
    expect(screen.queryAllByTestId('line-up-handle').filter((own) => own.dataset.touch !== 'none')).toEqual([]);
    expect(screen.getAllByTestId('rings')[0].getAttribute('d')).toBe('');
    expect(screen.getByLabelText('Your video')).toBeTruthy();
    rerender(draw({ lineUp: firstTwo }));
    expect(corners().map((own) => own.getAttribute('aria-label'))).toEqual(['Top left corner', 'Top right corner']);
    cleanup();
    render(draw());
    expect(corners()).toHaveLength(4);
    expect(screen.getAllByTestId('rings')[0].getAttribute('d')).toMatch(/^M/);
  });

  it('says where in the picture they tapped, also when they zoomed in', () => {
    render(draw({ lineUp: NOT_LINED_UP }));
    const { left, top, scale } = fit;
    tap({ x: left + 0.25 * scale, y: top + 0.5 * scale });
    expect(onSpot).toHaveBeenLastCalledWith(expect.closeTo(0.25), expect.closeTo(0.5));
    touch.zoom.value = 4;
    const close = zoomedFit(fit, 4, 0, 0);
    tap({ x: close.left + 0.4 * close.scale, y: close.top + 0.7 * close.scale });
    expect(onSpot).toHaveBeenLastCalledWith(expect.closeTo(0.4), expect.closeTo(0.7));
    expect(onHold).not.toHaveBeenCalled();
  });

  it('takes no tap next to the video, and no quick pinch', () => {
    render(draw({ lineUp: NOT_LINED_UP }));
    tap({ x: 150, y: 10 });
    tap({ x: 150, y: 300 }, 2);
    expect(onSpot).not.toHaveBeenCalled();
  });

  it('shows the whole picture again after the last corner, and only then', () => {
    const { rerender } = render(draw({ lineUp: firstTwo }));
    expect(touch.reset).not.toHaveBeenCalled();
    rerender(draw());
    expect(touch.reset).toHaveBeenCalledOnce();
    cleanup();
    render(draw({ step: 'mark' }));
    expect(touch.reset).toHaveBeenCalledOnce();
  });

  it('puts a corner right with a finger, as precisely as they zoomed in', () => {
    render(draw());
    const { onBegin, onUpdate, onFinalize } = gesture('pan').handlers;
    act(() => {
      onBegin({});
      onFinalize({}, true);
    });
    expect(onLineUp).not.toHaveBeenCalled();
    touch.zoom.value = 2;
    act(() => {
      onBegin({});
      onUpdate({ translationX: 30, translationY: 0 });
      onFinalize({}, true);
    });
    // The last one is the bottom left.
    const [[moved]] = onLineUp.mock.calls;
    expect(moved.board).toBe(lineUp.board);
    expect(moved.frame[3]).toEqual([expect.closeTo(0.1 + 30 / fit.scale / 2), expect.closeTo(1.1)]);
  });

  it('rolls back an interrupted corner drag before the next screen can use it', () => {
    const { rerender } = render(draw());
    const { onBegin, onUpdate, onFinalize } = gesture('pan').handlers;
    act(() => {
      onBegin({});
      onUpdate({ translationX: 0, translationY: -120 });
      onFinalize({}, false);
    });
    expect(onLineUp).not.toHaveBeenCalled();
    rerender(draw({ step: 'mark' }));
    tap(whereIs(20));
    expect(onHold).toHaveBeenCalledWith(1020);
  });

  it('does not commit a corner from the old viewport after unmounting', () => {
    const view = render(draw());
    const { onBegin, onUpdate, onFinalize } = gesture('pan').handlers;
    act(() => {
      onBegin({});
      onUpdate({ translationX: 0, translationY: -60 });
    });
    view.unmount();
    act(() => onFinalize({}, true));
    expect(onLineUp).not.toHaveBeenCalled();
  });

  it('drops an unfinished drag on Scan lights and returns to the full aligned frame', () => {
    const editor = (covered: boolean) => <EditorLayer covered={covered}>{draw()}</EditorLayer>;
    const { rerender } = render(editor(false));
    const { onBegin, onUpdate, onFinalize } = gesture('pan').handlers;
    act(() => {
      onBegin({});
      onUpdate({ translationX: 0, translationY: -80 });
    });
    rerender(editor(true));
    expect(screen.queryByTestId('line-up-handle')).toBeNull();
    tap(whereIs(20));
    expect(onHold).not.toHaveBeenCalled();
    rerender(editor(false));
    act(() => onFinalize({}, true));
    expect(touch.reset).toHaveBeenCalledOnce();
    expect(corners()).toHaveLength(4);
    expect(onLineUp).not.toHaveBeenCalled();
    expect(screen.getAllByTestId('rings')[0].getAttribute('d')).toMatch(/^M/);
  });

  it.each([true, false])('keeps Start over if a drag finishes late (success %s)', (success) => {
    const { rerender } = render(draw());
    const { onBegin, onUpdate, onFinalize } = gesture('pan').handlers;
    act(() => {
      onBegin({});
      onUpdate({ translationX: 0, translationY: -60 });
    });
    rerender(draw({ lineUp: NOT_LINED_UP }));
    act(() => {
      if (success) {
        onUpdate({ translationX: 5, translationY: -60 });
      }
      onFinalize({}, success);
    });
    rerender(draw({ lineUp: NOT_LINED_UP, step: 'mark' }));
    tap(whereIs(20));
    expect(onLineUp).not.toHaveBeenCalled();
    expect(onHold).not.toHaveBeenCalled();
    expect(screen.getAllByTestId('rings')[0].getAttribute('d')).toBe('');
  });

  it('restores the original corner when a drag ends on another handle', () => {
    const { rerender } = render(draw());
    const { onBegin, onUpdate, onFinalize } = gesture('pan').handlers;
    act(() => {
      onBegin({});
      onUpdate({ translationX: 0, translationY: -90 });
      onUpdate({ translationX: -9, translationY: -230 });
      onFinalize({}, true);
    });
    expect(onLineUp).not.toHaveBeenCalled();
    rerender(draw({ step: 'mark' }));
    tap(whereIs(20));
    expect(onHold).toHaveBeenCalledWith(1020);
  });

  it('zooms with two fingers, also when one of them is on a corner', () => {
    render(draw());
    const { onBegin, onUpdate, onFinalize } = gesture('pan').handlers;
    act(() => {
      onBegin({});
      onUpdate({ translationX: 10, translationY: 0 });
      touch.isPinching.value = true;
      onUpdate({ translationX: 30, translationY: 0 });
      // An iPhone ends the pinch with the first finger, and this one is still down.
      touch.isPinching.value = false;
      onUpdate({ translationX: 60, translationY: 0 });
      onFinalize({}, true);
    });
    expect(onLineUp).not.toHaveBeenCalled();
  });

  it('does not restart a drag when the finger on the corner stayed still through a pinch', () => {
    const { rerender } = render(draw());
    const { onBegin, onUpdate, onFinalize } = gesture('pan').handlers;
    act(() => onBegin({}));
    touch.isPinching.value = true;
    rerender(draw());
    touch.isPinching.value = false;
    rerender(draw());
    act(() => {
      onUpdate({ translationX: 30, translationY: -65 });
      onFinalize({}, true);
    });
    expect(onLineUp).not.toHaveBeenCalled();
  });
});

describe('marking holds', () => {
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
    // One row down.
    rerender(draw({ step: 'mark', lineUp: { board: lineUp.board, frame: square(0.1, 0.5, 0.8) } }));
    tap(whereIs(7));
    expect(onHold).toHaveBeenLastCalledWith(1002);
  });
});
