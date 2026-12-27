import { describe, expect, it } from 'vitest';
import { pageLayout, RAIL_WIDTH, SCRUBBER, UNDER_NAMES } from '../page-layout';

const UPRIGHT = { width: 1080, height: 1920 };
const IPHONE = [
  { width: 402, height: 874 },
  { top: 62, bottom: 34, left: 0, right: 0 },
] as const;
const IPHONE_14 = [
  { width: 390, height: 844 },
  { top: 47, bottom: 34, left: 0, right: 0 },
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
const SCREENS = { IPHONE, IPHONE_14, SMALL, DUO_OPEN, IPAD_UPRIGHT, IPAD_WIDE, ANDROID };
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
  it.each(cases)('$screen shows all of a video that is $shape, and keeps the controls on the screen', (each) => {
    const { room, video, controls, rail, names, scrubberTop } = pageLayout(each.size, each.insets, each.video);
    // Never cropped, and never another shape.
    expect(video.width).toBeLessThanOrEqual(room.width + 0.001);
    expect(video.height).toBeLessThanOrEqual(room.height + 0.001);
    expect(video.width / video.height).toBeCloseTo(each.video.width / each.video.height);
    expect(room.top).toBeGreaterThanOrEqual(0);
    // The controls and all that takes a finger for the line are above the phone's own strip, whole.
    const strip = each.size.height - each.insets.bottom + 0.001;
    expect(controls.top + controls.height).toBeLessThanOrEqual(strip);
    expect(scrubberTop + SCRUBBER).toBeLessThanOrEqual(strip);
    expect(controls.left).toBeGreaterThanOrEqual(0);
    expect(controls.left + controls.width).toBeLessThanOrEqual(each.size.width);
    // The last line is clear of the controls, and all that takes a finger for the names is clear of the line.
    expect(each.size.height - rail.bottom).toBeLessThanOrEqual(controls.top + 0.001);
    expect(each.size.height - names.bottom).toBeLessThanOrEqual(scrubberTop + 0.001);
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

  it('goes up behind the clock on a short phone, and ends where the screen does', () => {
    const { room, video } = pageLayout(...SMALL, UPRIGHT);
    expect(room.top).toBeCloseTo(1 / 3);
    expect([video.width, room.top + video.height]).toEqual([375, 667]);
  });

  it('floats the line and the controls at the bottom of a phone, with the names above them', () => {
    const at = ([size, insets]: (typeof SCREENS)[keyof typeof SCREENS]) => {
      const { line, controls, names, rail } = pageLayout(size, insets, UPRIGHT);
      return { line, controls, lastLine: size.height - names.bottom - UNDER_NAMES, rail: size.height - rail.bottom };
    };
    expect(at(IPHONE)).toEqual({
      line: 836,
      controls: { left: 16, width: 370, top: 770, height: 44 },
      lastLine: 760,
      rail: 760,
    });
    expect(at(IPHONE_14)).toEqual({
      line: 806,
      controls: { left: 16, width: 358, top: 740, height: 44 },
      lastLine: 730,
      rail: 730,
    });
    // No strip of its own, and still room for the time under the line.
    expect(at(SMALL)).toEqual({
      line: 639,
      controls: { left: 16, width: 343, top: 573, height: 44 },
      lastLine: 563,
      rail: 563,
    });
  });

  it('leaves the finger enough of the line under the controls to get hold of it', () => {
    for (const [size, insets] of [IPHONE, IPHONE_14, ANDROID, SMALL]) {
      const { controls, scrubberTop } = pageLayout(size, insets, UPRIGHT);
      expect(scrubberTop + SCRUBBER - controls.top - controls.height).toBe(26);
    }
  });

  it('gives the speeds a row of their own where the screen is too narrow for one', () => {
    const { controls, line } = pageLayout({ width: 320, height: 568 }, SMALL[1], UPRIGHT);
    expect([controls.height, controls.top + controls.height]).toEqual([96, line - 22]);
  });

  it('shows the still behind the video on a phone, and leaves anything bigger black', () => {
    const hasBackdrop = Object.entries(SCREENS).flatMap(([name, [size, insets]]) =>
      pageLayout(size, insets, UPRIGHT).hasBackdrop ? [name] : [],
    );
    expect(hasBackdrop).toEqual(['IPHONE', 'IPHONE_14', 'SMALL', 'ANDROID']);
  });

  it('leaves everything on an iPad and an open Duo where it was: a strip of controls under the video', () => {
    for (const [size, insets] of [IPAD_WIDE, IPAD_UPRIGHT, DUO_OPEN]) {
      const { room, line, controls } = pageLayout(size, insets, UPRIGHT);
      expect(line).toBe(room.top + room.height);
      expect(controls.top).toBeGreaterThanOrEqual(line);
    }
    const { line, names, room, video } = pageLayout(...DUO_OPEN, UPRIGHT);
    expect(line).toBe(544);
    // Beside the video, and not on it.
    expect(names.left + names.width).toBeLessThanOrEqual(room.left + video.left);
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

  it('keeps the controls as wide as on a phone on anything bigger', () => {
    const wide = ([size, insets]: (typeof SCREENS)[keyof typeof SCREENS]) => pageLayout(size, insets, UPRIGHT).controls;
    expect([IPAD_WIDE, IPAD_UPRIGHT, DUO_OPEN].map((screen) => wide(screen).width)).toEqual([402, 402, 402]);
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

  it.each(cases)('$screen goes up for the answers under a video that is $shape', (each) => {
    const UNDER = 76;
    const { width, height } = each.size;
    const before = pageLayout(each.size, each.insets, each.video);
    const { room, video, line, controls, rail, names, scrubberTop, under, hasBackdrop } = pageLayout(
      each.size,
      each.insets,
      each.video,
      false,
      UNDER,
    );
    // Still the same kind of screen.
    expect(hasBackdrop).toBe(before.hasBackdrop);
    expect([under.height, under.bottom]).toEqual([UNDER, each.insets.bottom]);
    const answers = height - under.bottom - under.height + 0.001;
    // The video, the controls and all that takes a finger for the line end over the answers.
    for (const bottom of [
      room.top + video.top + video.height,
      controls.top + controls.height,
      scrubberTop + SCRUBBER,
    ]) {
      expect(bottom).toBeLessThanOrEqual(answers);
    }
    // The answers are 12 down in it, and the time has 28 under the line on a phone.
    expect(answers + 12 - line).toBeGreaterThanOrEqual(28);
    expect(height - names.bottom).toBeLessThanOrEqual(scrubberTop + 0.001);
    expect(height - rail.bottom).toBeLessThanOrEqual(controls.top + 0.001);
    expect([under.left, under.width]).toEqual(hasBackdrop ? [0, width] : [controls.left, controls.width]);
  });

  it('is laid out for an upright video until the server has said how big it is', () => {
    expect(pageLayout(...IPHONE, null)).toEqual(pageLayout(...IPHONE, UPRIGHT));
    expect(pageLayout(...IPHONE, { width: 0, height: 0 })).toEqual(pageLayout(...IPHONE, UPRIGHT));
  });
});
