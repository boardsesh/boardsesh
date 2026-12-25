import { describe, expect, it } from 'vitest';
import { pageLayout } from '../../video-player/page-layout';
import { commentsLayout, heightOf, isVideoSeen, landing, moveVideo } from '../comments-layout';

const SCREENS = {
  iphone: [402, 874, 62, 34],
  se: [375, 667, 20, 0],
  android: [412, 915, 36, 24],
  androidLowBar: [412, 915, 24, 24],
  duoOpen: [867, 620, 24, 20],
  ipadUpright: [834, 1194, 24, 20],
  ipadWide: [1194, 834, 24, 20],
} as const;
type Screen = keyof typeof SCREENS;
const names = Object.keys(SCREENS) as Screen[];

const on = (screen: Screen, video = { width: 1080, height: 1920 }) => {
  const [width, height, top, bottom] = SCREENS[screen];
  const insets = { top, bottom, left: 0, right: 0 };
  const page = pageLayout({ width, height }, insets, video);
  return { page, height, width, top, layout: commentsLayout({ width, height }, insets, page) };
};
/** Where the video is on the screen, with so much of the comments showing. */
const videoAt = (screen: Screen, shown: number) => {
  const { page, layout } = on(screen);
  const { x, y, scale, opacity } = moveVideo(shown, layout);
  const height = page.video.height * scale;
  const width = page.video.width * scale;
  const middle = { x: page.room.left + page.video.left + page.video.width / 2 + x };
  const centre = page.room.top + page.video.top + page.video.height / 2 + y;
  return { top: centre - height / 2, bottom: centre + height / 2, left: middle.x - width / 2, width, height, opacity };
};

describe('where the comments go', () => {
  it('is under the video on a phone and an upright iPad, and beside it where that has room', () => {
    expect(names.filter((name) => on(name).layout.isBeside)).toEqual(['duoOpen', 'ipadWide']);
  });

  it.each(names)('fits on %s, and half of it is half the screen where it is under the video', (name) => {
    const { layout, width, height, top } = on(name);
    expect(layout.left).toBeGreaterThanOrEqual(0);
    expect(layout.left + layout.width).toBeLessThanOrEqual(width);
    if (!layout.isBeside) {
      expect(layout.half).toBe(height / 2);
      expect(layout.most).toBeGreaterThan(layout.half);
      expect(layout.most).toBeLessThanOrEqual(height - top);
    }
  });

  it.each(names)('leaves the whole video in sight at half height on %s', (name) => {
    const { layout, height, top } = on(name);
    const video = videoAt(name, layout.half);
    expect(video.top).toBeGreaterThanOrEqual(Math.min(top, on(name).page.room.top) - 0.001);
    expect(video.opacity).toBe(1);
    expect(video.height / video.width).toBeCloseTo(16 / 9);
    if (layout.isBeside) {
      expect(video.left).toBeGreaterThanOrEqual(0);
      expect(video.left + video.width).toBeLessThanOrEqual(layout.left);
      expect(video.height).toBe(on(name).page.video.height);
    } else {
      expect(video.bottom).toBeLessThanOrEqual(height - layout.half);
      expect(video.height).toBeGreaterThan(200);
    }
  });

  it.each(names)('never jumps while a finger drags it on %s', (name) => {
    const { layout } = on(name);
    const steps = Array.from({ length: Math.floor(layout.most) + 1 }, (_each, shown) => videoAt(name, shown));
    expect(steps[0].top).toBeCloseTo(on(name).page.room.top + on(name).page.video.top);
    for (const [index, now] of steps.entries()) {
      const before = steps[Math.max(0, index - 1)];
      expect(Math.abs(now.top - before.top)).toBeLessThan(2.5);
      expect(Math.abs(now.height - before.height)).toBeLessThan(3);
      expect(now.opacity).toBeLessThanOrEqual(1);
      expect(now.opacity).toBeGreaterThanOrEqual(0);
    }
  });

  it('has no video to look at any more at 90% of a phone or an upright iPad', () => {
    const isSeen = (name: Screen, height: 'half' | 'most') => isVideoSeen(on(name).layout[height], on(name).layout);
    expect(names.filter((name) => !isSeen(name, 'half'))).toEqual([]);
    expect(names.filter((name) => !isSeen(name, 'most'))).toEqual([
      'iphone',
      'se',
      'android',
      'androidLowBar',
      'ipadUpright',
    ]);
  });

  it('is under the clock before it gets small, on a phone that is too short for the page', () => {
    // The page starts behind the clock there. With the comments open that would hide the top of the video.
    expect(videoAt('se', 0).top).toBeLessThan(20);
    expect(videoAt('se', on('se').layout.half).top).toBeGreaterThanOrEqual(20);
  });

  it('makes room for a comment above the keyboard, and never stands higher than it can', () => {
    const { layout } = on('iphone');
    expect(heightOf(layout, false, 0)).toBe(437);
    expect(heightOf(layout, false, 336)).toBe(636);
    expect(heightOf(layout, false, 900)).toBe(layout.most);
    expect(heightOf(layout, true, 0)).toBe(layout.most);
  });
});

describe('letting go of it', () => {
  it.each([
    ['where it was', 437, 0, 'half'],
    ['almost at the top', 700, 0, 'most'],
    ['far down', 200, 0, 'closed'],
    ['thrown up', 500, -2500, 'most'],
    ['thrown down', 437, 2500, 'closed'],
    ['thrown down from the top', 780, 1500, 'half'],
  ] as const)('%s', (_what, shown, speed, where) => expect(landing(shown, speed, 437, 786)).toBe(where));
});
