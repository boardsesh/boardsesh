import { describe, expect, it } from 'vitest';
import { pageLayout, RAIL_WIDTH, UNDER_NAMES } from '../page-layout';

const UPRIGHT = { width: 1080, height: 1920 };
const IPHONE = [
  { width: 402, height: 874 },
  { top: 62, bottom: 34, left: 0, right: 0 },
] as const;
const SMALL = [
  { width: 375, height: 667 },
  { top: 20, bottom: 0, left: 0, right: 0 },
] as const;
const DUO_OPEN = [
  { width: 867, height: 620 },
  { top: 24, bottom: 20, left: 0, right: 0 },
] as const;
const IPAD_UPRIGHT = [
  { width: 834, height: 1194 },
  { top: 24, bottom: 20, left: 0, right: 0 },
] as const;
const IPAD_WIDE = [
  { width: 1194, height: 834 },
  { top: 24, bottom: 20, left: 0, right: 0 },
] as const;
const ANDROID = [
  { width: 412, height: 915 },
  { top: 36, bottom: 24, left: 0, right: 0 },
] as const;
const SCREENS = { IPHONE, SMALL, DUO_OPEN, IPAD_UPRIGHT, IPAD_WIDE, ANDROID };
const SIZES = {
  upright: UPRIGHT,
  tall: { width: 1080, height: 2340 },
  square: { width: 900, height: 900 },
  lying: { width: 1920, height: 1080 },
};

const cases = Object.entries(SCREENS).flatMap(([screen, [size, insets]]) =>
  Object.entries(SIZES).map(([shape, video]) => ({ screen, shape, size, insets, video })),
);

describe('one page', () => {
  it.each(cases)('$screen shows all of a video that is $shape, and keeps the bar on the screen', (each) => {
    const { room, video, bar, rail, names } = pageLayout(each.size, each.insets, each.video);
    // Never cropped, and never another shape.
    expect(video.width).toBeLessThanOrEqual(room.width + 0.001);
    expect(video.height).toBeLessThanOrEqual(room.height + 0.001);
    expect(video.width / video.height).toBeCloseTo(each.video.width / each.video.height);
    expect(room.top).toBeGreaterThanOrEqual(0);
    // The controls are under the video and above the home indicator, whole.
    expect(bar.top).toBeCloseTo(room.top + room.height);
    expect(bar.top + bar.controlsTop + 44).toBeLessThanOrEqual(each.size.height - each.insets.bottom + 0.001);
    expect(bar.controlsTop).toBeGreaterThanOrEqual(0);
    // The names never run under the rail, and neither of them leaves the screen.
    expect(names.left).toBeGreaterThanOrEqual(0);
    expect(names.width).toBeGreaterThan(160);
    expect(names.left + names.width).toBeLessThanOrEqual(rail.left);
    expect(rail.left + RAIL_WIDTH).toBeLessThanOrEqual(each.size.width);
  });

  it('fills the width of a phone, under the clock', () => {
    const { room, video, namesOnVideo } = pageLayout(...IPHONE, UPRIGHT);
    expect([video.width, video.height, room.top, namesOnVideo]).toEqual([402, (402 * 16) / 9, 62, true]);
  });

  it('ends the last line of the names where the rail ends, on the video and beside it', () => {
    for (const [size, insets] of [IPHONE, IPAD_WIDE]) {
      const { names, rail } = pageLayout(size, insets, UPRIGHT);
      expect(names.bottom + UNDER_NAMES).toBe(rail.bottom);
    }
  });

  it('goes up behind the clock on a short phone before the video gets smaller', () => {
    const { room, video } = pageLayout(...SMALL, UPRIGHT);
    expect(room.top).toBe(0);
    expect(video.height).toBeCloseTo(611);
    expect(video.width).toBeCloseTo((611 * 9) / 16);
  });

  it('moves the rail into the black beside the video, and the names too where there is room', () => {
    const beside = ([size, insets]: (typeof SCREENS)[keyof typeof SCREENS]) => {
      const { video, room, rail, names, namesOnVideo } = pageLayout(size, insets, UPRIGHT);
      const from = room.left + video.left;
      return {
        rail: rail.left >= from + video.width,
        names: names.left + names.width <= from,
        namesOnVideo,
      };
    };
    const onIt = { rail: false, names: false, namesOnVideo: true };
    const besideIt = { rail: true, names: true, namesOnVideo: false };
    expect([IPHONE, SMALL, ANDROID].map(beside)).toEqual([onIt, onIt, onIt]);
    expect(beside(IPAD_UPRIGHT)).toEqual({ rail: true, names: false, namesOnVideo: true });
    expect([DUO_OPEN, IPAD_WIDE].map(beside)).toEqual([besideIt, besideIt]);
  });

  it('keeps the bar as wide as on a phone on anything bigger', () => {
    const wide = ([size, insets]: (typeof SCREENS)[keyof typeof SCREENS]) => pageLayout(size, insets, UPRIGHT).bar;
    expect([IPAD_WIDE, IPAD_UPRIGHT, DUO_OPEN, SMALL].map((screen) => wide(screen).width)).toEqual([
      402, 402, 402, 375,
    ]);
    expect(wide(IPAD_WIDE).left).toBe((1194 - 402) / 2);
  });

  it.each(cases)('$screen gives the names the room of a rail that is gone, for one that is $shape', (each) => {
    const { names: before, ...others } = pageLayout(each.size, each.insets, each.video);
    const { names, ...now } = pageLayout(each.size, each.insets, each.video, false);
    // Nothing else moves, and the names only grow to the right.
    expect(now).toEqual(others);
    expect({ ...names, width: 0 }).toEqual({ ...before, width: 0 });
    expect(names.width).toBeGreaterThanOrEqual(before.width);
    expect(names.left + names.width).toBeLessThanOrEqual(each.size.width - 16);
  });

  it('gives them more only where the rail stands on the video', () => {
    const gained = ([size, insets]: (typeof SCREENS)[keyof typeof SCREENS]) =>
      pageLayout(size, insets, UPRIGHT, false).names.width - pageLayout(size, insets, UPRIGHT).names.width;
    expect([IPHONE, DUO_OPEN, IPAD_UPRIGHT, IPAD_WIDE].map(gained)).toEqual([68, 0, 0, 0]);
  });

  it('is laid out for an upright video until the server has said how big it is', () => {
    expect(pageLayout(...IPHONE, null)).toEqual(pageLayout(...IPHONE, UPRIGHT));
    expect(pageLayout(...IPHONE, { width: 0, height: 0 })).toEqual(pageLayout(...IPHONE, UPRIGHT));
  });
});
