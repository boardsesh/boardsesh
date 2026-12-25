import { describe, expect, it } from 'vitest';
import { aspectOf, cropAfter, fillFrame, fitInside, MAX_ZOOM, STAGE_GAP, stageFrames } from '../stage-layout';

const frame = { width: 200, height: 500 };
const upright = 9 / 16;
const centred = { x: 0.5, y: 0.5, zoom: 1 };

describe('aspectOf', () => {
  it('reads the shape of a video, and takes an unknown one for an upright phone video', () => {
    expect(aspectOf({ width: 1920, height: 1080 })).toBeCloseTo(16 / 9);
    expect(aspectOf({ width: 0, height: 0 })).toBe(upright);
  });
});

describe('fitInside', () => {
  it('shows the whole video, centred', () => {
    expect(fitInside({ width: 200, height: 200 }, 2)).toEqual({ left: 0, top: 50, width: 200, height: 100 });
    expect(fitInside({ width: 200, height: 200 }, 0.5)).toEqual({ left: 50, top: 0, width: 100, height: 200 });
  });
});

describe('fillFrame', () => {
  it('covers the frame and never shows past the edge of the video', () => {
    for (const aspect of [upright, 3 / 4, 16 / 9]) {
      for (const crop of [centred, { x: 0, y: 1, zoom: 1 }, { x: 1, y: 0, zoom: 3 }]) {
        const { left, top, width, height } = fillFrame(frame, aspect, crop);
        expect(left).toBeLessThanOrEqual(0);
        expect(top).toBeLessThanOrEqual(0);
        expect(left + width).toBeGreaterThanOrEqual(frame.width - 0.001);
        expect(top + height).toBeGreaterThanOrEqual(frame.height - 0.001);
        expect(width / height).toBeCloseTo(aspect);
      }
    }
  });
});

describe('cropAfter', () => {
  it('follows the finger, then stops at the edge', () => {
    const before = fillFrame(frame, upright, centred);
    const dragged = fillFrame(frame, upright, cropAfter(frame, upright, centred, { x: 20, y: 0 }, 1));
    expect(dragged.left).toBeCloseTo(before.left + 20);
    const far = cropAfter(frame, upright, centred, { x: 5000, y: 0 }, 1);
    expect(fillFrame(frame, upright, far).left).toBeCloseTo(0);
    // The saved crop is where it stopped, so the next drag starts moving at once.
    expect(fillFrame(frame, upright, cropAfter(frame, upright, far, { x: -10, y: 0 }, 1)).left).toBeCloseTo(-10);
  });

  it('keeps the middle in the middle while pinching, within limits', () => {
    const zoomed = cropAfter(frame, upright, centred, { x: 0, y: 0 }, 2);
    expect(zoomed).toEqual({ x: expect.closeTo(0.5), y: expect.closeTo(0.5), zoom: 2 });
    expect(cropAfter(frame, upright, centred, { x: 0, y: 0 }, 0.2).zoom).toBe(1);
    expect(cropAfter(frame, upright, centred, { x: 0, y: 0 }, 99).zoom).toBe(MAX_ZOOM);
  });
});

describe('stageFrames', () => {
  const stage = { width: 403, height: 600 };

  it('puts upright videos side by side with a gap', () => {
    const { a, b } = stageFrames(stage, 'split', { a: upright, b: 3 / 4 });
    expect(a).toEqual({ left: 0, top: 0, width: 200, height: 600 });
    expect(b).toEqual({ left: 200 + STAGE_GAP, top: 0, width: 200, height: 600 });
  });

  it('puts two sideways videos one above the other', () => {
    const { a, b } = stageFrames(stage, 'split', { a: 16 / 9, b: 16 / 9 });
    expect(a.width).toBe(stage.width);
    expect(b.top).toBeCloseTo(a.height + STAGE_GAP);
  });

  it('gives both the same frame as a ghost', () => {
    const { a, b } = stageFrames(stage, 'ghost', { a: 16 / 9, b: upright });
    expect(a).toEqual(b);
    expect(b.width / b.height).toBeCloseTo(upright);
  });
});
