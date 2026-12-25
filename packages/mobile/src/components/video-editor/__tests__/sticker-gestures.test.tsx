// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { StickerPlace, VideoLayout } from '@boardsesh/video-edit';

vi.mock(
  'react-native-reanimated',
  async () => (await import('../../video-compare/__tests__/fake-reanimated')).reanimated,
);
vi.mock(
  'react-native-gesture-handler',
  async () => (await import('../../video-post/__tests__/fake-gestures')).gestureHandler,
);

import { fingers } from '../../video-post/__tests__/fake-gestures';
import { cornerOf, type LaidSticker } from '../sticker-geometry';
import { useFocusGesture } from '../use-focus-gesture';
import { useStickerGesture } from '../use-sticker-gesture';

const FRAME = { width: 270, height: 480 };
const SIZE = { width: 100, height: 60 };
const MIDDLE: StickerPlace = { x: 0.5, y: 0.5, scale: 1, turn: 0 };
/** A shared value, on one thread. */
const shared = <Value,>(value: Value) => ({ value }) as never;
/** What reached React, in order. */
let heard: unknown[] = [];

beforeEach(() => {
  heard = [];
});
afterEach(cleanup);

function touchStickers(chosen: string | null = null, playhead = shared(0)) {
  const laid = {
    value: [
      { id: 'board', place: MIDDLE },
      { id: 'flash', place: { ...MIDDLE, y: 0.1 } },
    ] as readonly LaidSticker[],
  };
  const chosenNow = { value: chosen };
  const input = {
    frame: FRAME,
    laid: laid as never,
    sizes: shared({ board: SIZE, flash: SIZE }),
    chosen: chosenNow as never,
    playhead,
    card: { id: 'before', untilMs: 0 },
    onGrab: (id: string) => void heard.push(`grab ${id}`),
    onPlace: (id: string, place: StickerPlace) => void heard.push([id, place]),
    onTap: (id: string | null) => void heard.push(['tap', id]),
  };
  renderHook(() => useStickerGesture(input));
  const placeOf = (id: string) => laid.value.find((sticker) => sticker.id === id)?.place;
  return { placeOf, chosenNow };
}
const move = (translationX: number, translationY: number) =>
  fingers.pan.onUpdate({ x: 135 + translationX, y: 240 + translationY, translationX, translationY });

describe('one finger', () => {
  it('moves the sticker under it, and tells React only when it starts and when it is done', () => {
    const { placeOf, chosenNow } = touchStickers();
    act(() => {
      fingers.pan.onBegin({ x: 135, y: 240 });
      move(10, 0);
      move(20, 48);
      move(27, 48);
    });
    expect(placeOf('board')).toMatchObject({ x: 0.6, y: 0.6 });
    expect(placeOf('flash')).toMatchObject({ x: 0.5, y: 0.1 });
    expect(chosenNow.value).toBe('board');
    expect(heard).toEqual(['grab board']);
    act(() => fingers.pan.onFinalize({}));
    expect(heard).toEqual(['grab board', ['board', placeOf('board')]]);
  });

  it('leaves everything alone when it is not on a sticker, or only touched one', () => {
    const { placeOf } = touchStickers('board');
    act(() => {
      fingers.pan.onBegin({ x: 10, y: 440 });
      move(50, 50);
      fingers.pan.onFinalize({});
      fingers.pan.onBegin({ x: 135, y: 240 });
      fingers.pan.onFinalize({});
    });
    expect([placeOf('board'), heard]).toEqual([MIDDLE, []]);
  });

  it('sizes and turns the chosen sticker by its corner', () => {
    const { placeOf } = touchStickers('board');
    const corner = cornerOf(FRAME, MIDDLE, SIZE);
    const [armX, armY] = [corner.x - 135, corner.y - 240];
    act(() => {
      fingers.pan.onBegin(corner);
      fingers.pan.onUpdate({ x: 135 + armX * 2, y: 240 + armY * 2, translationX: armX, translationY: armY });
      fingers.pan.onFinalize({});
    });
    expect(placeOf('board')).toMatchObject({ x: 0.5, y: 0.5, turn: 0 });
    expect(placeOf('board')?.scale).toBeCloseTo(2);
  });

  it('picks a sticker, or the video, with a tap', () => {
    touchStickers();
    act(() => {
      fingers.tap.onEnd({ x: 135, y: 48 });
      fingers.tap.onEnd({ x: 135, y: 440 });
    });
    expect(heard).toEqual([
      ['tap', 'flash'],
      ['tap', null],
    ]);
  });
});

describe('while the board before the video fills the frame', () => {
  it('leaves what is under it alone, and a tap anywhere picks that board', () => {
    const { placeOf } = touchStickers('flash', shared(-1));
    act(() => {
      fingers.pan.onBegin({ x: 135, y: 240 });
      move(50, 50);
      fingers.pinch.onStart({ focalX: 135, focalY: 48 });
      fingers.pinch.onUpdate({ scale: 2 });
      fingers.pan.onFinalize({});
      fingers.tap.onEnd({ x: 135, y: 240 });
    });
    expect([placeOf('board'), placeOf('flash')?.scale, heard]).toEqual([MIDDLE, 1, [['tap', 'before']]]);
  });
});

describe('two fingers', () => {
  it('make it bigger and turn it, without a jump from where the first finger had it', () => {
    const { placeOf } = touchStickers();
    act(() => {
      fingers.pan.onBegin({ x: 135, y: 240 });
      move(27, 0);
      // The second finger lands. Between them is the middle of the sticker.
      fingers.pinch.onStart({ focalX: 162, focalY: 240 });
      fingers.turn.onStart({ anchorX: 162, anchorY: 240 });
    });
    expect(placeOf('board')?.x).toBeCloseTo(0.6);
    act(() => {
      fingers.pinch.onUpdate({ scale: 1.5 });
      fingers.turn.onUpdate({ rotation: Math.PI / 6 });
      fingers.pan.onFinalize({});
    });
    const place = placeOf('board');
    expect(place?.x).toBeCloseTo(0.6);
    expect(place?.y).toBeCloseTo(0.5);
    expect(place?.scale).toBeCloseTo(1.5);
    expect(place?.turn).toBeCloseTo(30);
    expect(heard).toEqual(['grab board', ['board', place]]);
  });

  it('mean the chosen sticker when they land around it, and nothing without one', () => {
    const { placeOf } = touchStickers('flash');
    const pinch = () =>
      act(() => {
        fingers.pan.onBegin({ x: 20, y: 440 });
        fingers.pinch.onStart({ focalX: 135, focalY: 48 });
        fingers.pinch.onUpdate({ scale: 2 });
        fingers.pan.onFinalize({});
      });
    pinch();
    expect(placeOf('flash')?.scale).toBe(2);
    cleanup();
    heard = [];
    const { placeOf: untouched } = touchStickers();
    pinch();
    expect([untouched('flash')?.scale, untouched('board')?.scale, heard]).toEqual([1, 1, []]);
  });
});

describe('dragging the video in its frame', () => {
  const FILLED: VideoLayout = { fit: 'fill', focusX: 0.5, focusY: 0.5 };
  it('moves at once, and tells React when the finger leaves', () => {
    const layout = { value: FILLED };
    renderHook(() =>
      useFocusGesture({
        frame: FRAME,
        aspect: 3 / 4,
        layout: layout as never,
        canMove: true,
        onFocus: (next) => void heard.push(next),
        onTap: () => void heard.push('tap'),
      }),
    );
    act(() => {
      fingers.pan.onStart({});
      fingers.pan.onUpdate({ translationX: -9, translationY: 0 });
      fingers.pan.onUpdate({ translationX: -18, translationY: 0 });
    });
    expect(layout.value.focusX).toBeCloseTo(0.7);
    expect(heard).toEqual([]);
    act(() => fingers.pan.onFinalize({}));
    expect(heard).toEqual([layout.value]);
    // A tap also ends the drag that never began.
    act(() => {
      fingers.pan.onFinalize({});
      fingers.tap.onEnd({});
    });
    expect(heard).toEqual([layout.value, 'tap']);
  });
});
