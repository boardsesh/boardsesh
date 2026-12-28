import { mapPoint } from '@boardsesh/spray-wall-geometry';
import { describe, expect, it, vi } from 'vitest';
import { chooseHomewallFit, confirmsHomewallBolts } from '../homewall';
import { locateBoard } from '../registration';
import { lightPanelWeights, predictBoard } from '../registration-net';

const identity = [1, 0, 0, 0, 1, 0, 0, 0, 1];
const installed = Array.from({ length: 81 }, (_, index): [number, number] => [
  ((index % 9) + 0.5) / 9,
  (Math.floor(index / 9) + 0.5) / 9,
]);
const candidate = { fit: identity, evidence: 14, margin: 0.14, total: 24, support: 23, spread: true };
const ambiguous = { ...candidate, margin: 0.01 };

describe('Homewall contrast', () => {
  it('recovers a weak fit but keeps the original for similar peaks', () => {
    const original = { ...candidate, margin: 0.09 };
    expect(chooseHomewallFit(ambiguous, candidate)).toBe(candidate);
    expect(chooseHomewallFit(original, candidate)).toBe(original);
    const stronger = { ...candidate, margin: 0.23 };
    expect(chooseHomewallFit(original, stronger)).toBe(stronger);
  });

  it('leaves a near tie to the climber if neither grid is reliable', () => {
    for (const failure of [{ margin: 0.03 }, { support: 16 }, { spread: false }, { evidence: 5 }]) {
      expect(chooseHomewallFit(ambiguous, { ...candidate, ...failure })).toBeNull();
    }
  });
});

function square(width: number) {
  return { width, height: width, data: new Uint8ClampedArray(width * width * 4).fill(127) };
}

describe('physical confirmation before skipping the editor', () => {
  it('requires dark centres across enough installed holds, independent of LED colours', () => {
    const image = square(576);
    const { data, width } = image;
    expect(confirmsHomewallBolts(image, identity, installed)).toBe(false);
    for (const [u, v] of installed) {
      const start = (Math.floor(v * width) * width + Math.floor(u * width)) * 4;
      data.fill(0, start, start + 3);
    }
    expect(confirmsHomewallBolts(image, identity, installed)).toBe(true);
    expect(confirmsHomewallBolts(image, identity, installed.slice(0, 35))).toBe(false);
    expect(confirmsHomewallBolts(image, [1, 0, 0.04, 0, 1, 0, 0, 0, 1], installed)).toBe(false);
    expect(confirmsHomewallBolts(image, [1, 0, 0, 0, 1, 1, 0, 0, 1], installed)).toBe(false);
    for (const [u, v] of installed) {
      const offset = ((Math.floor(v * width) + 8) * width + Math.floor(u * width) + 8) * 4;
      // The projected centre lies on a pixel boundary.
      data.fill(0, offset - 4, offset + 3);
      data.fill(0, offset - 4 * width - 4, offset - 4 * width + 3);
    }
    expect(confirmsHomewallBolts(image, identity, installed)).toBe(false);
  });

  it('does not mistake the edge of a shadow for a bolt', () => {
    const image = square(576);
    for (let i = 0; i < image.width ** 2; i++) {
      if (i % 64 < 32) {
        image.data.fill(0, i * 4, i * 4 + 3);
      }
    }
    expect(confirmsHomewallBolts(image, identity, installed)).toBe(false);
  });

  it('ignores a single bright pair on either side of each centre', () => {
    const image = square(576);
    for (const [u, v] of installed) {
      const start = (Math.floor(v * image.width) * image.width + Math.floor(u * image.width)) * 4;
      image.data.fill(255, start - 16, start - 13);
      image.data.fill(255, start + 16, start + 19);
    }
    expect(confirmsHomewallBolts(image, identity, installed)).toBe(false);
  });

  it('rejects narrow vertical grooves and high-frequency noise', () => {
    const image = square(576);
    for (const initial of [0, 15, 21, 173]) {
      let seed = initial;
      for (let i = 0; i < image.width ** 2; i++) {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        const stripe = i % 16 === 0 ? 77 : 137;
        const grey = initial ? 88 + ((seed >>> 16) % 81) : stripe;
        image.data.fill(grey, i * 4, i * 4 + 3);
      }
      expect(confirmsHomewallBolts(image, identity, installed)).toBe(false);
    }
  });
});

vi.mock('../registration-net', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../registration-net')>()),
  predictBoard: vi.fn(),
}));

function panelPattern(scale: number, grooves = false) {
  const image = square(72 * scale);
  const weights = lightPanelWeights();
  expect(weights).toHaveLength(72 * 72);
  for (let y = 0; y < image.width; y++) {
    for (let x = 0; x < image.width; x++) {
      const index = (y * image.width + x) * 4;
      const coefficient = weights[Math.floor(y / scale) * 72 + Math.floor(x / scale)];
      const scratch = grooves && (x % 64 === 31 || x % 64 === 32);
      image.data.fill(127 + coefficient - (scratch ? 40 : 0), index, index + 3);
    }
  }
  return image;
}

function predictCentres() {
  const predictor = vi.mocked(predictBoard).mockClear();
  predictor.mockResolvedValue(installed.map(([u, v]) => ({ u, v, x: u, y: v, weight: 0.4 })));
  return predictor;
}

it('reuses the prediction and masks the Homewall filter separately for each kit', async () => {
  const image = panelPattern(4);
  const predictor = predictCentres();
  const pause = () => null;
  expect(await locateBoard(image, 'kilter-8', pause, installed.slice(0, 9))).toBeNull();
  const found = await locateBoard(image, 'kilter-8', pause, installed);
  expect(predictor).toHaveBeenCalledTimes(2);
  expect(found?.confident).toBe(false);
  for (const [u, v] of installed) {
    const [x, y] = mapPoint(found!.fit, u, v);
    expect(Math.hypot(x - u, y - v)).toBeLessThan(0.02);
  }
});

it('leaves a sharply matching Homewall with vertical scratches editable', async () => {
  predictCentres();
  const found = await locateBoard(panelPattern(8, true), 'kilter-8', () => null, installed);
  expect(found?.confident).toBe(false);
});
