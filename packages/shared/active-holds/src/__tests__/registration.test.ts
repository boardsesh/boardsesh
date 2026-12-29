import { mapPoint } from '@boardsesh/spray-wall-geometry';
import { describe, expect, it, vi } from 'vitest';
import { initialPlane, plausible, pooledPlane } from '../board-fit';
import { contrastPatterns } from '../contrast-model';
import { bytes } from '../convolution';
import { rectifiedView } from '../rectified-view';
import { alignmentMargin, refinePlane } from '../refine-plane';
import { canSkipReview, locateBoard, recoverContrast } from '../registration';
import {
  predictBoard,
  predictPartialBoard,
  predictRectifiedBoard,
  prepareBoard,
  registrationProfile,
  SIDE,
  type Prediction,
} from '../registration-net';

const identity = [1, 0, 0, 0, 1, 0, 0, 0, 1];
const plane = [0.48, 0.08, 0.01, -0.05, 0.85, 0.11, -0.02, 0.34, 1];
const installed = Array.from({ length: 81 }, (_, i): [number, number] => [
  ((i % 9) + 0.5) / 9,
  (Math.floor(i / 9) + 0.5) / 9,
]);
const predictions = installed.map(([u, v]): Prediction => {
  const [x, y] = mapPoint(plane, u, v);
  return { x, y, u, v, weight: 0.4 };
});
const pause = () => null;

describe('recovering a single board plane', () => {
  it('fits perspective despite unrelated votes in the middle of the frame', () => {
    const occlusion = predictions.slice(26, 53).map((vote) => ({ ...vote, u: 0.33, v: 0.92, weight: 0.1 }));
    const recovered = initialPlane([...predictions, ...occlusion]);
    expect(recovered!.count).toBeGreaterThanOrEqual(81);
    for (const { u, v, x, y } of predictions) {
      const [across, down] = mapPoint(recovered!.fit, u, v);
      expect(across).toBeCloseTo(x, 3);
      expect(down).toBeCloseTo(y, 3);
    }
  });

  it('rejects a single corner, a line, folds and an upside-down view', () => {
    expect(initialPlane(predictions.slice(0, 16))).toBeNull();
    expect(initialPlane(predictions.map((vote) => ({ ...vote, x: vote.y })))).toBeNull();
    expect(plausible([1, 0, 0, 0, 1, 0, -2, 0, 1])).toBe(false);
    expect(plausible([-1, 0, 1, 0, -1, 1, 0, 0, 1])).toBe(false);
  });

  it('centres pooled predictions on the visible board and restores the original coordinates', async () => {
    const weak = predictions.map((vote) => ({ ...vote, weight: 0.015 }));
    const left = weak.filter(({ u }) => u < 0.35);
    const right = weak.filter(({ u }) => u > 0.65);
    expect(initialPlane(weak)).toBeNull();
    expect(await pooledPlane([left], pause)).toBeNull();
    const estimate = await pooledPlane([left, right], pause);
    expect(estimate).not.toBeNull();
    for (const { u, v, x, y } of weak) {
      const [across, down] = mapPoint(estimate!, u, v);
      expect(Math.hypot(across - x, down - y)).toBeLessThan(0.035);
    }
  });

  it('rejects pooled votes without enough spatial support or an upright plane', async () => {
    expect(await pooledPlane([predictions.slice(0, 11)], pause)).toBeNull();
    expect(await pooledPlane([predictions.map((vote) => ({ ...vote, x: vote.y }))], pause)).toBeNull();
    expect(await pooledPlane([predictions.map((vote) => ({ ...vote, x: 1 - vote.x }))], pause)).toBeNull();
  });

  it('can stop a pooled fit after the initial solve', async () => {
    const stop = vi
      .fn<() => Promise<void>>()
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error('Stopped'));
    await expect(pooledPlane([predictions], stop)).rejects.toThrow('Stopped');
    expect(stop).toHaveBeenCalledTimes(2);
  });

  it('has no advantage over an adjacent row on a repeated pattern', () => {
    const stripes = Float32Array.from({ length: 176 ** 2 }, (_, i) => (i % 8 < 4 ? 1 : -1));
    const kernel = Int8Array.from({ length: 72 ** 2 }, (_, i) => (i % 4 < 2 ? 60 : -60));
    expect(alignmentMargin(stripes, kernel, 'kilter-1')).toBeCloseTo(0, 6);
    expect(alignmentMargin(stripes, kernel, 'moonboard-6')).toBeCloseTo(0, 6);
  });
});

function pattern(kernel = registrationProfile('kilter-1')!.coefficients) {
  const width = 288;
  const pixels = new Uint8ClampedArray(width * width * 4);
  for (let y = 0; y < width; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const coefficient = kernel[Math.floor(y / 4) * 72 + Math.floor(x / 4)];
      pixels.fill(127 + coefficient, i, i + 3);
      pixels[i + 3] = 255;
    }
  }
  return { data: pixels, width, height: width };
}

describe('rechecking local contrast after placement fails', () => {
  const rough = { fit: identity, support: 0.3, count: 81 };
  const alternate = new Int8Array(bytes(contrastPatterns['kilter-1'][0]).buffer);

  it('ships two signed 72 by 72 patterns for each trained layout', () => {
    expect(Object.keys(contrastPatterns)).toHaveLength(13);
    for (const [scope, patterns] of Object.entries(contrastPatterns)) {
      expect(registrationProfile(scope)).not.toBeNull();
      expect(patterns).toHaveLength(2);
      for (const encoded of patterns) {
        const weights = new Int8Array(bytes(encoded).buffer);
        expect(weights).toHaveLength(72 ** 2);
        expect(weights.some((coefficient) => coefficient > 0)).toBe(true);
        expect(weights.some((coefficient) => coefficient < 0)).toBe(true);
      }
    }
  });

  it('keeps a recovered grid editable and does not carry an earlier kit mask into a second scan', async () => {
    const image = pattern(alternate);
    expect(await recoverContrast(image, 'kilter-1', pause, installed.slice(0, 9), [rough])).toBeNull();
    const result = await recoverContrast(image, 'kilter-1', pause, installed, [rough]);
    expect(result?.confident).toBe(false);
    const [x, y] = mapPoint(result!.fit, 0.5, 0.5);
    expect(x).toBeCloseTo(0.5, 2);
    expect(y).toBeCloseTo(0.5, 2);
  });

  it('cannot place a grid without a plane, a trained layout or visible contrast', async () => {
    const image = pattern(alternate);
    expect(await recoverContrast(image, 'kilter-1', pause, installed, [])).toBeNull();
    expect(await recoverContrast(image, 'woods-1', pause, installed, [rough])).toBeNull();
    image.data.fill(128);
    expect(await recoverContrast(image, 'kilter-1', pause, installed, [rough])).toBeNull();
  });

  it('respects cancellation during the contrast retry', async () => {
    const stop = vi.fn<() => Promise<void>>().mockResolvedValueOnce(undefined).mockRejectedValue(new Error('Stopped'));
    await expect(recoverContrast(pattern(alternate), 'kilter-1', stop, installed, [rough])).rejects.toThrow('Stopped');
    expect(stop).toHaveBeenCalledTimes(2);
  });
});

describe('on-device weights', () => {
  it('keeps a plausible grid editable for uncertain layouts and ambiguous shifts', () => {
    for (const layout of ['decoy-2', 'moonboard-6', 'tension-11']) {
      expect(canSkipReview(layout, 0.5, 35, 1, 0.4)).toBe(false);
    }
    expect(canSkipReview('kilter-1', 0.23, 12, 0.9, 0.12)).toBe(true);
    expect(canSkipReview('moonboard-3', 0.3, 24, 1, 0.14)).toBe(false);
    expect(canSkipReview('moonboard-3', 0.3, 24, 1, 0.17)).toBe(true);
    expect(canSkipReview('tension-10', 0.3, 24, 0.89, 0.2)).toBe(false);
    expect(canSkipReview('kilter-8', 0.22, 24, 1, 0.4)).toBe(false);
  });

  it('confirms the centred pattern and rejects a blank scene', async () => {
    const image = pattern();
    const kernel = registrationProfile('kilter-1')!.coefficients;
    const refined = await refinePlane(image, identity, kernel, pause, 'kilter-1');
    expect(refined.spread).toBe(true);
    expect(refined.margin).toBeGreaterThan(0.12);
    expect(refined.evidence).toBeGreaterThan(12);
    const blank = { ...image, data: new Uint8ClampedArray(image.data.length) };
    expect(await locateBoard(blank, 'kilter-1', pause, installed)).toBeNull();
    expect(await locateBoard(blank, 'woods-1', pause, installed)).toBeUndefined();
  });

  it('cannot verify a fit from evidence outside the installed kit', async () => {
    const result = await locateBoard(pattern(), 'kilter-1', pause, installed.slice(0, 9));
    expect(result).toBeNull();
  });

  it('recovers the correct column when an edge is missing from the Kilter Original view', async () => {
    const image = pattern();
    const kernel = registrationProfile('kilter-1')!.coefficients;
    for (const sign of [-1, 1]) {
      const width = 216;
      const start = sign === 1 ? 0 : image.width - width;
      const pixels = new Uint8ClampedArray(width * image.height * 4);
      for (let row = 0; row < image.height; row++) {
        const first = (row * image.width + start) * 4;
        pixels.set(image.data.subarray(first, first + width * 4), row * width * 4);
      }
      const shift = (sign * 32 - start) / image.height;
      const result = await refinePlane(
        { ...image, width, data: pixels },
        [1, 0, shift, 0, 1, 0, 0, 0, 1],
        kernel,
        pause,
        'kilter-1',
      );
      expect(result).toMatchObject({ corrected: true });
      expect(mapPoint(result.fit, 0.5, 0.5)[0]).toBeCloseTo(0.5 - start / image.height, 2);
    }
  });

  it('can stop while sampling rows of a frame', async () => {
    let checks = 0;
    await expect(
      prepareBoard(pattern(), () => {
        if (++checks === 3) {
          throw new Error('Stopped');
        }
        return null;
      }),
    ).rejects.toThrow('Stopped');
  });

  it('loads the quantised partial model and yields during prediction', async () => {
    const image = await prepareBoard(pattern(), pause);
    const layout = registrationProfile('kilter-1')!.index;
    await expect(predictPartialBoard(image, layout, () => Promise.reject(new Error('Stopped')))).rejects.toThrow(
      'Stopped',
    );
    const votes = await predictPartialBoard(image, layout, pause);
    expect(votes.length).toBeGreaterThan(0);
    expect(votes.every(({ u, v, weight }) => [u, v, weight].every(Number.isFinite))).toBe(true);
  });

  it('uses the quantised correction network to recover the centre in source coordinates', async () => {
    const view = await rectifiedView(pattern(), identity, SIDE, pause);
    const input = await prepareBoard(view.image, pause);
    const votes = await predictRectifiedBoard(input, registrationProfile('kilter-1')!.index, pause);
    expect(votes.length).toBeGreaterThan(0);
    expect(votes.every(({ u, v, weight }) => [u, v, weight].every(Number.isFinite))).toBe(true);
    const recovered = initialPlane(view.originalPositions(votes));
    expect(recovered).not.toBeNull();
    const [x, y] = mapPoint(recovered!.fit, 0.5, 0.5);
    expect(x).toBeCloseTo(0.5, 1);
    expect(y).toBeCloseTo(0.5, 1);
  });

  it('can interrupt a network pass and run a fresh one', async () => {
    const image = await prepareBoard(pattern(), pause);
    const layout = registrationProfile('kilter-1')!.index;
    let count = 0;
    await expect(
      predictBoard(image, layout, () => {
        count++;
        if (count === 12) {
          throw new Error('Stopped');
        }
        return null;
      }),
    ).rejects.toThrow('Stopped');
    expect(count).toBe(12);
    const votes = await predictBoard(image, layout, pause);
    expect(votes.every(({ u, v, weight }) => [u, v, weight].every(Number.isFinite))).toBe(true);
  });
});
