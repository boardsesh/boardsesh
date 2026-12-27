import { describe, expect, it } from 'vitest';
import { watermarkStays, type FrameRect, type WatermarkStay } from '../index';

const FRAME = 1080 / 1920;
const SHAPE = 0.32;
const WHOLE: FrameRect = { left: 0, top: 0, width: 1, height: 1 };
const SPLIT: FrameRect = { left: 0, top: 300 / 1920, width: 1, height: 1260 / 1920 };
const stays = (seconds: number, stage = SPLIT, seed = 'one') =>
  watermarkStays({ seconds, stage, pictureShape: SHAPE, frameAspect: FRAME, seed });
const edges = ({ centerX, centerY, width }: WatermarkStay) => {
  const height = width * SHAPE * FRAME;
  return {
    left: centerX - width / 2,
    right: centerX + width / 2,
    top: centerY - height / 2,
    bottom: centerY + height / 2,
  };
};
const cornerOf = ({ centerX, centerY }: WatermarkStay) =>
  `${centerY < 0.5 ? 'top' : 'bottom'} ${centerX < 0.5 ? 'left' : 'right'}`;

describe('watermarkStays', () => {
  it('is there from the first frame to the last, four seconds at a time', () => {
    const all = stays(13);
    expect(all.map(({ startSeconds, endSeconds }) => [startSeconds, endSeconds])).toEqual([
      [0, 4],
      [4, 8],
      [8, 12],
      [12, 13],
    ]);
  });

  it('needs 45 for the longest video, and stays put for a last half second', () => {
    expect(stays(180)).toHaveLength(45);
    expect(stays(8.4).at(-1)).toMatchObject({ startSeconds: 4, endSeconds: 8.4 });
    expect(stays(0.2)).toHaveLength(1);
    expect(stays(0)).toEqual([]);
  });

  it('jumps across the picture, through all four corners', () => {
    const order = ['top left', 'bottom right', 'top right', 'bottom left'];
    const corners = stays(32).map(cornerOf);
    const first = order.indexOf(corners[0]);
    expect(corners).toEqual(corners.map((_, index) => order[(first + index) % 4]));
  });

  it('always starts in the same corner for one comparison, and not in one for all', () => {
    expect(stays(20)).toEqual(stays(20));
    const firsts = Array.from({ length: 40 }, (_, index) => cornerOf(stays(4, SPLIT, `comparison ${index}`)[0]));
    expect(new Set(firsts).size).toBe(4);
  });

  it.each([
    ['split', SPLIT],
    ['the whole frame', WHOLE],
    ['a tall, narrow ghost', { left: 0.1, top: 0, width: 0.8, height: 1 }],
    ['a ghost that was filmed sideways', { left: 0, top: 0.342, width: 1, height: 0.316 }],
  ])('keeps to the stage and out of its middle: %s', (_name, stage: FrameRect) => {
    for (const stay of stays(16, stage)) {
      const { left, right, top, bottom } = edges(stay);
      expect(left).toBeGreaterThan(stage.left);
      expect(right).toBeLessThan(stage.left + stage.width);
      expect(top).toBeGreaterThan(stage.top);
      expect(bottom).toBeLessThan(stage.top + stage.height);
      const third = stage.width / 3;
      expect(right <= stage.left + third || left >= stage.left + 2 * third).toBe(true);
    }
  });

  it('is a fifth of the frame wide', () => {
    expect(stays(4)[0].width).toBe(0.2);
  });
});
