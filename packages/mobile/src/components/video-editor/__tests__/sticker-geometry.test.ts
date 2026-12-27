import { describe, expect, it } from 'vitest';
import type { StickerPlace } from '@boardsesh/video-edit';
import { NO_TOUCH } from '../../video-compare/place-ghost';
import {
  cornerOf,
  grabAt,
  nudgeSticker,
  OUTLINE_GAP,
  pulled,
  stickerAfter,
  type LaidSticker,
} from '../sticker-geometry';
import { focusAfter, hiddenWays, stepFocus } from '../video-focus';

// Half as wide as the design frame, so a sticker of 100 by 60 takes 50 by 30 points.
const FRAME = { width: 270, height: 480 };
const SIZE = { width: 100, height: 60 };
const MIDDLE: StickerPlace = { x: 0.5, y: 0.5, scale: 1, turn: 0 };
const lay = (id: string, place: Partial<StickerPlace> = {}): LaidSticker => ({ id, place: { ...MIDDLE, ...place } });

describe('what is under a finger', () => {
  const sizes = { under: SIZE, top: SIZE };
  const at = (x: number, y: number, chosen: string | null = null, stickers = [lay('under'), lay('top')]) =>
    grabAt(FRAME, stickers, sizes, chosen, { x, y });

  it('is the sticker on top, or nothing', () => {
    expect(at(135, 240)).toEqual({ id: 'top', isCorner: false });
    expect(at(20, 20)).toBeNull();
    // Not measured yet, so nobody can say where it ends.
    expect(grabAt(FRAME, [lay('new')], sizes, null, { x: 135, y: 240 })).toBeNull();
  });

  it('gives a small sticker the room of a thumb', () => {
    const small = [lay('top', { scale: 0.4 })];
    // 20 by 12 points now, and 22 to each side can still be hit.
    expect(at(135 + 21, 240 + 21, null, small)?.id).toBe('top');
    expect(at(135 + 24, 240, null, small)).toBeNull();
  });

  it('goes by where a turned sticker is, not by where it was', () => {
    const upright = [lay('top', { turn: 90, scale: 2 })];
    // 100 by 60 on the screen, standing on its short side.
    expect(at(135, 240 + 48, null, upright)?.id).toBe('top');
    expect(at(135 + 48, 240, null, upright)).toBeNull();
  });

  it('finds the corner of the chosen sticker first, also when another lies there', () => {
    const corner = cornerOf(FRAME, MIDDLE, SIZE);
    expect(corner).toEqual({ x: 135 + 25 + OUTLINE_GAP, y: 240 + 15 + OUTLINE_GAP });
    expect(at(corner.x, corner.y, 'under')).toEqual({ id: 'under', isCorner: true });
    expect(at(corner.x, corner.y)).toEqual({ id: 'top', isCorner: false });
  });
});

describe('moving a sticker', () => {
  it('follows the finger, and its middle stays on the video', () => {
    expect(stickerAfter(FRAME, MIDDLE, { ...NO_TOUCH, moved: { x: 27, y: -48 } })).toMatchObject({ x: 0.6, y: 0.4 });
    expect(stickerAfter(FRAME, MIDDLE, { ...NO_TOUCH, moved: { x: 9_999, y: -9_999 } })).toMatchObject({ x: 1, y: 0 });
  });

  it('keeps its corner under the finger that pulls it', () => {
    const corner = cornerOf(FRAME, MIDDLE, SIZE);
    const arm = { x: corner.x - 135, y: corner.y - 240 };
    // Twice as far from the middle, and a quarter turn on.
    const to = { x: 135 - arm.y * 2, y: 240 + arm.x * 2 };
    const pull = pulled(FRAME, MIDDLE, corner, to);
    expect(pull.pinch).toBeCloseTo(2);
    expect(pull.turned).toBeCloseTo(90);
    expect(stickerAfter(FRAME, MIDDLE, { ...NO_TOUCH, ...pull })).toMatchObject({ x: 0.5, y: 0.5 });
  });

  it('turns the short way round where the angle jumps', () => {
    const middle = { x: 135, y: 240 };
    const from = { x: middle.x - 50, y: middle.y + 1 };
    const to = { x: middle.x - 50, y: middle.y - 1 };
    expect(Math.abs(pulled(FRAME, MIDDLE, from, to).turned)).toBeLessThan(5);
  });

  it('does the same in steps, and never past the ends', () => {
    expect(nudgeSticker(MIDDLE, 'left').x).toBeCloseTo(0.48);
    expect(nudgeSticker(MIDDLE, 'down').y).toBeCloseTo(0.52);
    expect(nudgeSticker(MIDDLE, 'turnRight').turn).toBe(5);
    const steps = (nudge: Parameters<typeof nudgeSticker>[1]) =>
      Array.from({ length: 80 }).reduce<StickerPlace>((place) => nudgeSticker(place, nudge), MIDDLE);
    expect([steps('right').x, steps('up').y, steps('bigger').scale, steps('smaller').scale]).toEqual([1, 0, 3, 0.4]);
  });
});

describe('which part of the video shows', () => {
  const PHOTO = 3 / 4;
  const FILLED = { fit: 'fill', focusX: 0.5, focusY: 0.5 } as const;

  it('follows the finger up to the edge of the video', () => {
    // 480 high makes it 360 wide, so 90 of it is out of sight.
    expect(focusAfter(FRAME, PHOTO, FILLED, { x: 45, y: 100 })).toEqual({ ...FILLED, focusX: 0 });
    expect(focusAfter(FRAME, PHOTO, FILLED, { x: -9, y: 0 }).focusX).toBeCloseTo(0.6);
    expect(focusAfter(FRAME, PHOTO, FILLED, { x: -900, y: 0 }).focusX).toBe(1);
  });

  it('has nothing to drag when all of it shows', () => {
    const all = { ...FILLED, fit: 'fit' } as const;
    expect(focusAfter(FRAME, PHOTO, all, { x: 45, y: 45 })).toEqual(all);
    expect([hiddenWays(PHOTO, all), hiddenWays(9 / 16, FILLED)]).toEqual([[], []]);
    expect([hiddenWays(PHOTO, FILLED), hiddenWays(1 / 2, FILLED)]).toEqual([['across'], ['down']]);
    expect(hiddenWays(9 / 16, { ...FILLED, zoom: 1.5 })).toEqual(['across', 'down']);
  });

  it('gets to the very edge in steps', () => {
    const steps = Array.from({ length: 7 }).reduce<Parameters<typeof stepFocus>[0]>(
      (layout) => stepFocus(layout, 'across', 1),
      FILLED,
    );
    expect(steps).toEqual({ ...FILLED, focusX: 1 });
    expect(stepFocus(FILLED, 'down', -1).focusY).toBe(0.4);
  });
});
