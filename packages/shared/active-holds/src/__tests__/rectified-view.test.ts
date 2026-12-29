import { mapPoint, type Homography } from '@boardsesh/spray-wall-geometry';
import { describe, expect, it, vi } from 'vitest';
import { rectifiedView } from '../rectified-view';
import { boardCrop } from '../registration-crop';
import { predictRectifiedBoard, prepareBoard, SIDE } from '../registration-net';

function pattern(width: number, height: number) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      data.set([x, y, (x % 2) * 255, 255], 4 * (y * width + x));
    }
  }
  return { data, width, height };
}
const pause = () => null;
const vote = { x: 0.5, y: 0.5, u: 0.55, v: 0.42, weight: 0.5 };
const identity = [1, 0, 0, 0, 1, 0, 0, 0, 1];

describe('sampling a rough plane for another coordinate estimate', () => {
  it('centres a square board, removes padding votes and preserves predicted coordinates', async () => {
    const view = await rectifiedView(pattern(144, 144), identity, SIDE, pause);
    const sample = (x: number, y: number) => {
      const at = 4 * (y * SIDE + x);
      return Array.from(view.image.data.slice(at, at + 2));
    };
    expect(sample(99, 123)).toEqual([75, 99]);
    expect(sample(168, 99)).toEqual([0, 0]);
    expect(view.originalPositions([vote, { ...vote, x: 0.1 }, { ...vote, y: 0.9 }])).toEqual([vote]);
  });

  it.each([
    [110, 200],
    [200, 110],
  ])('maps an oblique view into the %i × %i source', async (width, height) => {
    const fit: Homography = [0.36, -0.15, 0.18, 0.05, 0.4, 0.03, 0.15, 0.25, 1];
    const view = await rectifiedView(pattern(width, height), fit, SIDE, pause);
    const x = 111.5;
    const y = 124.5;
    const projected = mapPoint(fit, (x - 24) / 144, (y - 24) / 144);
    const [placed] = view.originalPositions([{ ...vote, x: x / SIDE, y: y / SIDE }]);
    expect(placed.x).toBeCloseTo(projected[0], 8);
    expect(placed.y).toBeCloseTo(projected[1], 8);
    const at = (124 * SIDE + 111) * 4;
    expect(Math.abs(view.image.data[at] - 200 * placed.x)).toBeLessThan(1.25);
    expect(Math.abs(view.image.data[at + 1] - 200 * placed.y)).toBeLessThan(1.25);
  });

  it('keeps the invisible region beyond the projection horizon out of the fit', async () => {
    const fit = [1, 0, 0, 0, 1, 0, 10, 0, 1];
    const view = await rectifiedView(pattern(144, 144), fit, SIDE, pause);
    expect(view.originalPositions([{ ...vote, x: 0, y: 0 }])).toEqual([]);
    expect(view.image.data.slice(0, 3)).toEqual(new Uint8ClampedArray(3));
  });

  it('stops during sampling and during prediction', async () => {
    const image = pattern(SIDE, SIDE);
    const stop = vi.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('cancel'));
    await expect(rectifiedView(image, identity, SIDE, stop)).rejects.toThrow('cancel');
    const input = await prepareBoard(image, pause);
    expect(input).not.toBeNull();
    await expect(predictRectifiedBoard(input, 0, () => Promise.reject(new Error('cancel')))).rejects.toThrow('cancel');
    expect(await predictRectifiedBoard(null, 0, pause)).toEqual([]);
  });

  it('allows space around close-ups only when enough cells saw a board', async () => {
    const image = pattern(96, 192);
    const votes = Array.from({ length: 200 }, () => ({ ...vote, x: 0.25 }));
    expect(await boardCrop(image, votes.slice(0, 23), SIDE, pause, 'wider')).toBeNull();
    const view = await boardCrop(image, votes, SIDE, pause, 'wider');
    expect(view?.originalPositions([vote, { ...vote, x: 0.9 }])).toEqual([{ ...vote, x: 0.25 }]);
    const at = 4 * (SIDE * 96 + 96);
    expect(view?.image.data[at]).toBe(48);
    expect(view?.image.data[at + 1]).toBe(96);
  });
});
