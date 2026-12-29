import { squareToQuad, type Quad } from '@boardsesh/spray-wall-geometry';
import { expect, it } from 'vitest';
import { moonFrameRanking, rankMoonFrame, sampleMoonFrame } from '../moon-context';

const pause = () => null;
const width = 200;
const height = 400;
const image = { width, height, data: new Uint8ClampedArray(width * height * 4) };
const corners: Quad = [
  [0.2, 0.1],
  [0.8, 0.1],
  [0.8, 1.8],
  [0.2, 1.8],
];
const dark = Array.from({ length: 50 }, (_, index) => ({ holdId: index + 1, score: 0 }));

it.each([12, 18] as const)('centres the hold above the LED on a %i-row board using frame widths', async (rows) => {
  const pixels = new Uint8ClampedArray(image.data);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      pixels.set([x, y / 2, 0, 255], 4 * (y * width + x));
    }
  }
  const input = await sampleMoonFrame({ ...image, data: pixels }, squareToQuad(corners), rows, pause);
  const step = 1.7 / (rows - 1);
  for (const [column, row] of [
    [0, 1],
    [10, rows],
  ]) {
    const at = 3 * ((19 - row) * 8 * 160 + (4 + column) * 8);
    expect(input!.pixels[at] * 64 + 112).toBeCloseTo((0.2 + column * 0.06) * width - 0.5);
    expect(
      Math.abs(input!.pixels[at + 1] * 64 + 112 - ((1.8 - (row - 1 + 0.33) * step) * width - 0.5) / 2),
    ).toBeLessThan(0.51);
  }
  let calls = 0;
  await expect(
    moonFrameRanking({ ...image, data: pixels }, rows, corners, dark, () => {
      calls++;
      if (calls === 200) {
        throw new Error('cancelled');
      }
      return null;
    }),
  ).rejects.toThrow('cancelled');
});

it('reads the first channel of the exported model at the correct lattice offsets', async () => {
  const pixels = new Uint8ClampedArray(image.data);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      pixels.set([x, y / 2, 0, 255], 4 * (y * width + x));
    }
  }
  for (const [column, row] of [
    [0, 1],
    [10, 18],
    [5, 5],
    [4, 9],
    [10, 6],
  ]) {
    const x = Math.round((0.2 + column * 0.06) * width);
    const y = Math.round((1.8 - ((row - 1) * 1.7) / 17) * width);
    pixels.set([255, 255, 255, 255, 255, 255, 255, 255], 4 * (y * width + x));
  }
  const signals = Array.from({ length: 198 }, (_, index) => ({ holdId: index + 1, score: 0 }));
  const ranked = await moonFrameRanking({ ...image, data: pixels }, 18, corners, signals, pause);
  expect(ranked?.anchors).toEqual([1, 50, 93]);
  expect(ranked?.weights[1]).toBeCloseTo(2.497, 2);
});

it('does not use padding on a blank image, an incomplete scan or repeated positions', async () => {
  await expect(moonFrameRanking(image, 18, corners, dark, pause)).resolves.toBeNull();
  const unexpected = () => {
    throw new Error('unexpected inference');
  };
  for (const signals of [dark.slice(0, 23), [...dark, dark[0]], [...dark, { holdId: 133, score: 1 }]]) {
    await expect(moonFrameRanking(image, 12, corners, signals, unexpected)).resolves.toBeNull();
  }
});

it('blends relative lights with position evidence without promoting the entire background', () => {
  const signals = dark.map(({ holdId }) => ({ holdId, score: holdId === 25 ? 0.99 : 0.1 }));
  const result = rankMoonFrame(signals, (id) => (id === 1 ? 20 : 2 * Number(id >= 25)));
  expect(result?.anchors).toEqual([1, 25, 26, 27, 28]);
  expect(result?.weights[1]).toBe(7);
  expect(result?.weights[25]).toBeCloseTo(1 + 0.6 * Math.log(99 * 9));
  expect(Object.keys(result!.weights)).toHaveLength(24);
  expect(signals[0].holdId).toBe(1);
  expect(rankMoonFrame(signals, () => 1)).toBeNull();
});

it('never uses an unsupported pair of bright spots to suggest a climb', () => {
  const pair = dark.map(({ holdId }) => ({ holdId, score: holdId <= 2 ? 0.999 : 0.01 }));
  expect(rankMoonFrame(pair, () => 0)).toBeNull();
  expect(rankMoonFrame(pair, (id) => (id <= 2 ? 0 : 1.1))?.weights[1]).toBeUndefined();
});
