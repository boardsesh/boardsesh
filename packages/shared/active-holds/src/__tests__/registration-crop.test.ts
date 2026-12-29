import { mapPoint } from '@boardsesh/spray-wall-geometry';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { refinePlane } from '../refine-plane';
import { locateBoard } from '../registration';
import { boardCrop } from '../registration-crop';
import {
  predictBoard,
  predictPartialBoard,
  predictRectifiedBoard,
  prepareBoard,
  SIDE,
  type Prediction,
} from '../registration-net';

vi.mock('../registration-net', async (load) => ({
  ...(await load<typeof import('../registration-net')>()),
  prepareBoard: vi.fn(async (image) => image),
  predictBoard: vi.fn(),
  predictPartialBoard: vi.fn(),
  predictRectifiedBoard: vi.fn(),
}));
vi.mock('../refine-plane', () => ({ refinePlane: vi.fn() }));

const pause = () => null;
const image = { width: 200, height: 400, data: new Uint8ClampedArray(200 * 400 * 4).fill(123) };
const installed = Array.from({ length: 81 }, (_, i): [number, number] => [
  ((i % 9) + 0.5) / 9,
  (Math.floor(i / 9) + 0.5) / 9,
]);
const vote = { x: 0.25, y: 0.5, u: 0.5, v: 0.5, weight: 0.5 };
const sparse = Array.from({ length: 12 }, () => vote);
const closeVotes = installed.map(([u, v]): Prediction => ({
  x: 0.5 + (u - 0.5) * 0.6,
  y: 0.5 + (v - 0.5) * 0.8,
  u,
  v,
  weight: 0.5,
}));

describe('focusing the registration network', () => {
  it('centres a portrait crop, drops padding votes and keeps board coordinates', async () => {
    const crop = (await boardCrop(image, sparse, SIDE, pause))!;
    const centre = (SIDE / 2) * SIDE * 4;
    expect(crop.image.data[centre]).toBe(0);
    expect(crop.image.data[centre + (SIDE / 2) * 4]).toBe(123);
    const original = crop.originalPositions([vote, { ...vote, x: 0 }, { ...vote, x: 1 }]);
    expect(original).toHaveLength(1);
    expect(original[0]).toMatchObject({ u: vote.u, v: vote.v, weight: vote.weight });
    expect(original[0].x).toBeCloseTo(0.25 - 0.25 / 1.43);
    expect(original[0].y).toBeCloseTo(0.5);
  });

  it('keeps the sampled square centred near a landscape frame edge', async () => {
    const nearEdge = sparse.map((point) => ({ ...point, x: 0.8, y: 0.125 }));
    const crop = (await boardCrop({ ...image, width: 400, height: 200 }, nearEdge, SIDE, pause))!;
    const original = crop.originalPositions([
      { ...vote, x: 0.5 },
      { ...vote, y: 0.1 },
    ]);
    expect(original).toHaveLength(1);
    expect(original[0].x).toBeCloseTo(0.8);
    expect(original[0].y).toBeCloseTo(0.125);
  });

  it('does no resampling without evidence or when the board already fills the view', async () => {
    const stop = vi.fn(pause);
    for (const guesses of [[], sparse.slice(0, 9), Array<Prediction>(193).fill(vote)]) {
      expect(await boardCrop(image, guesses, SIDE, stop)).toBeNull();
    }
    expect(stop).not.toHaveBeenCalled();
  });
});

const prediction = vi.mocked(predictBoard);
const partial = vi.mocked(predictPartialBoard);
const rectified = vi.mocked(predictRectifiedBoard);
const refine = vi.mocked(refinePlane);
const evidence = { evidence: 20, margin: 0.3, total: 24, support: 24, spread: true };

describe('recovering a missing or uncertain grid', () => {
  beforeEach(() => {
    vi.mocked(prepareBoard).mockClear();
    prediction.mockReset().mockResolvedValue(closeVotes);
    partial.mockReset().mockResolvedValue([]);
    rectified.mockReset().mockResolvedValue([]);
    refine.mockReset().mockImplementation(async (_, fit) => ({ ...evidence, fit }));
  });

  it('fits in the original image and always leaves a recovery editable', async () => {
    prediction.mockResolvedValueOnce(sparse);
    const result = await locateBoard(image, 'kilter-8', pause, installed);
    expect(result?.confident).toBe(false);
    expect(prediction).toHaveBeenCalledTimes(2);
    expect(partial).not.toHaveBeenCalled();
    expect(prediction.mock.calls[1][0]).toMatchObject({ width: SIDE, height: SIDE });
    expect(refine.mock.calls[0][0]).toBe(image);
    for (const { x, y, u, v } of closeVotes) {
      const [across, down] = mapPoint(result!.fit, u, v);
      expect(across).toBeCloseTo(0.25 + (x - 0.5) / 1.43, 5);
      expect(down).toBeCloseTo(0.5 + (y - 0.5) / 1.43, 5);
    }
  });

  it('preserves a valid first match, even when it needs review', async () => {
    refine.mockImplementationOnce(async (_, fit) => ({ ...evidence, margin: 0.03, fit }));
    expect((await locateBoard(image, 'kilter-1', pause, installed))?.confident).toBe(false);
    expect(prediction).toHaveBeenCalledOnce();
    expect(partial).not.toHaveBeenCalled();
    expect(rectified).not.toHaveBeenCalled();
  });

  it('uses the rough plane even if the local contrast check rejected it', async () => {
    refine.mockImplementationOnce(async (_, fit) => ({ ...evidence, spread: false, fit }));
    prediction.mockResolvedValueOnce(closeVotes).mockResolvedValueOnce([]);
    rectified.mockResolvedValueOnce(
      installed.map(([u, v]) => ({
        x: 0.125 + u * 0.75,
        y: 0.125 + v * 0.75,
        u,
        v,
        weight: 0.5,
      })),
    );
    const recovered = await locateBoard(image, 'kilter-1', pause, installed);
    expect(rectified).toHaveBeenCalledOnce();
    expect(recovered?.confident).toBe(false);
    expect(refine.mock.calls[1][0]).toBe(image);
    const [x, y] = mapPoint(recovered!.fit, 0.4, 0.6);
    expect(x).toBeCloseTo(0.44, 5);
    expect(y).toBeCloseTo(0.58, 5);
  });

  it('keeps a weak placement if the second view lacks a clear advantage', async () => {
    const weak = { ...evidence, evidence: 5, margin: 0.05 };
    for (const fallback of [{ evidence: 6 }, { margin: 0.05 }, { support: 16 }, { spread: false }]) {
      rectified.mockResolvedValueOnce(closeVotes);
      refine.mockImplementationOnce(async (_, fit) => ({ ...weak, fit }));
      refine.mockImplementationOnce(async (_, fit) => ({ ...evidence, fit, ...fallback }));
      expect((await locateBoard(image, 'kilter-1', pause, installed))?.score).toBeCloseTo(5 / 60);
    }
    expect(rectified).toHaveBeenCalledTimes(4);
    expect(partial).not.toHaveBeenCalled();
  });

  it('combines weak views only as a seed and checks the grid against original pixels', async () => {
    const weak = closeVotes.map((point) => ({ ...point, x: point.x / 2, weight: 0.015 }));
    prediction.mockResolvedValueOnce(weak.filter(({ v }) => v < 0.35)).mockResolvedValue([]);
    partial.mockResolvedValueOnce(weak.filter(({ v }) => v > 0.65));
    rectified.mockResolvedValueOnce(closeVotes);
    const recovered = await locateBoard(image, 'kilter-1', pause, installed);
    expect(recovered?.confident).toBe(false);
    expect(refine).toHaveBeenCalledOnce();
    expect(refine.mock.calls[0][0]).toBe(image);
    expect(rectified).toHaveBeenCalledOnce();
    const [x, y] = mapPoint(recovered!.fit, 0.5, 0.5);
    expect(x).toBeCloseTo(0.25, 5);
    expect(y).toBeCloseTo(0.5, 5);
  });

  it('keeps a combined estimate out of the editor when the fresh check is ambiguous', async () => {
    const weak = closeVotes.map((point) => ({ ...point, x: point.x / 2, weight: 0.015 }));
    prediction.mockResolvedValueOnce(weak).mockResolvedValue([]);
    partial.mockResolvedValueOnce(weak);
    rectified.mockResolvedValueOnce(closeVotes);
    refine.mockImplementation(async (_, fit) => ({ ...evidence, fit, margin: 0.03 }));
    expect(await locateBoard(image, 'kilter-1', pause, installed)).toBeNull();
    // Only one rough plane. Both contrast patterns must also reject it.
    expect(refine).toHaveBeenCalledTimes(3);
    expect(rectified).toHaveBeenCalledOnce();
  });

  it('tries both contrast patterns on the strongest rough plane, always for review', async () => {
    const weak = closeVotes.map((point) => ({ ...point, x: point.x / 2, weight: 0.1 }));
    prediction.mockResolvedValueOnce(weak).mockResolvedValue([]);
    partial.mockResolvedValueOnce(closeVotes);
    refine.mockImplementationOnce(async (_, fit) => ({ ...evidence, spread: false, fit }));
    refine.mockImplementationOnce(async (_, fit) => ({ ...evidence, spread: false, fit }));
    refine.mockImplementationOnce(async (_, fit) => ({ ...evidence, margin: 0.039, fit }));
    refine.mockImplementationOnce(async (_, fit) => ({
      evidence: 4,
      margin: 0.04,
      total: 20,
      support: 14,
      spread: true,
      fit,
    }));
    const result = await locateBoard(image, 'kilter-1', pause, installed);
    expect(result?.confident).toBe(false);
    expect(result?.score).toBeCloseTo((4 / 60) * 0.7);
    expect(refine).toHaveBeenCalledTimes(4);
    expect(refine.mock.calls[2][0]).toBe(image);
    expect(refine.mock.calls[2][1]).toEqual(refine.mock.calls[1][1]);
    expect(refine.mock.calls[3][2]).not.toEqual(refine.mock.calls[2][2]);
    expect(mapPoint(result!.fit, 0.5, 0.5)[0]).toBeCloseTo(0.5);
  });

  it('never spends a sixth prediction on an unsuccessful frame', async () => {
    const weakPlane = closeVotes.map((point) => ({ ...point, x: point.x / 2, weight: 0.1 }));
    prediction.mockResolvedValueOnce(weakPlane).mockResolvedValue([]);
    partial.mockResolvedValueOnce(weakPlane);
    refine.mockImplementation(async (_, fit) => ({ ...evidence, spread: false, fit }));
    expect(await locateBoard(image, 'kilter-1', pause, installed)).toBeNull();
    expect(prediction).toHaveBeenCalledTimes(3);
    expect(partial).toHaveBeenCalledOnce();
    expect(rectified).toHaveBeenCalledOnce();
  });

  it('cancels between pooled fitting passes before sampling a new view', async () => {
    const weak = closeVotes.map((point) => ({ ...point, x: point.x / 2, weight: 0.015 }));
    let pooling = false;
    prediction
      .mockResolvedValueOnce(weak)
      .mockResolvedValueOnce([])
      .mockImplementationOnce(async () => {
        pooling = true;
        return [];
      });
    partial.mockResolvedValueOnce(weak);
    const stop = vi
      .fn<() => Promise<void>>()
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error('Stopped'));
    await expect(locateBoard(image, 'kilter-1', () => (pooling ? stop() : null), installed)).rejects.toThrow('Stopped');
    expect(stop).toHaveBeenCalledTimes(2);
    expect(rectified).not.toHaveBeenCalled();
  });

  it('allows a stronger view to correct a weak first fit and propagates cancellation', async () => {
    const weak = { ...evidence, evidence: 4, margin: 0.02 };
    refine.mockImplementationOnce(async (_, fit) => ({ ...weak, fit }));
    rectified.mockResolvedValueOnce(closeVotes);
    expect(await locateBoard(image, 'kilter-1', pause, installed)).toMatchObject({ confident: false, score: 20 / 60 });
    refine.mockImplementationOnce(async (_, fit) => ({ ...weak, fit }));
    rectified.mockRejectedValueOnce(new Error('Stopped'));
    await expect(locateBoard(image, 'kilter-1', pause, installed)).rejects.toThrow('Stopped');
  });

  it('checks the full original image for a clipped board after a failed zoom', async () => {
    prediction.mockResolvedValueOnce(closeVotes).mockResolvedValueOnce([]);
    refine.mockImplementationOnce(async (_, fit) => ({ ...evidence, spread: false, fit }));
    partial.mockResolvedValueOnce(closeVotes);
    const result = await locateBoard(image, 'kilter-1', pause, installed);
    expect(prepareBoard).toHaveBeenCalledTimes(2);
    expect(partial.mock.calls[0][0]).toBe(prediction.mock.calls[0][0]);
    expect(partial).toHaveBeenCalledWith(image, 0, pause);
    expect(Object.keys(result!).sort()).toEqual(['confident', 'fit', 'score']);
    expect(result?.confident).toBe(false);
    expect(mapPoint(result!.fit, 0.5, 0.5)[0]).toBeCloseTo(0.5);
  });

  it('does not replace a weak fit without a distinct, well-supported improvement', async () => {
    const weak = { ...evidence, support: 16, margin: 0.05 };
    for (const fallback of [
      { evidence: 4.99 },
      { evidence: 15 },
      { margin: 0.05 },
      { support: 17 },
      { spread: false },
    ]) {
      partial.mockResolvedValueOnce(closeVotes);
      refine.mockImplementationOnce(async (_, fit) => ({ ...weak, fit }));
      refine.mockImplementationOnce(async (_, fit) => ({ ...evidence, fit, ...fallback }));
      expect((await locateBoard(image, 'kilter-1', pause, installed))?.score).toBeCloseTo((20 / 60) * (16 / 24));
    }
    expect(partial).toHaveBeenCalledTimes(5);
  });

  it('uses a better clipped view for review and propagates cancellation', async () => {
    refine.mockImplementationOnce(async (_, fit) => ({ ...evidence, fit, support: 16, margin: 0.02 }));
    refine.mockImplementationOnce(async (_, fit) => ({ ...evidence, fit }));
    partial.mockResolvedValueOnce(closeVotes);
    expect(await locateBoard(image, 'kilter-1', pause, installed)).toMatchObject({ confident: false, score: 20 / 60 });
    partial.mockRejectedValueOnce(new Error('Stopped'));
    refine.mockImplementationOnce(async (_, fit) => ({ ...evidence, fit, support: 16, margin: 0.02 }));
    await expect(locateBoard(image, 'kilter-1', pause, installed)).rejects.toThrow('Stopped');
  });

  it('never skips review after correcting a repeated column pattern', async () => {
    refine.mockImplementationOnce(async (_, fit) => ({ ...evidence, fit, corrected: true }));
    expect((await locateBoard(image, 'kilter-1', pause, installed))?.confident).toBe(false);
    expect(partial).not.toHaveBeenCalled();
  });

  it('does not retry when only extensions would make the kit span the panel', async () => {
    prediction.mockResolvedValueOnce(sparse);
    const extensions: [number, number][] = [
      [0.1, 1],
      [0.9, 1.1],
      [-0.1, 0.8],
      [1.1, 0.8],
    ];
    expect(await locateBoard(image, 'kilter-1', pause, [...installed.slice(0, 9), ...extensions])).toBeNull();
    expect(prediction).toHaveBeenCalledOnce();
    expect(partial).not.toHaveBeenCalled();
  });

  it('can retry a rejected first fit but rejects ambiguous, weak or scattered recoveries', async () => {
    refine.mockImplementation(async (_, fit) => ({ ...evidence, fit, spread: false }));
    for (const reason of [{ evidence: 4.99 }, { margin: 0.079 }, { support: 17 }, { spread: false }]) {
      refine.mockImplementationOnce(async (_, fit) => ({ ...evidence, fit, spread: false }));
      refine.mockImplementationOnce(async (_, fit) => ({ ...evidence, fit, ...reason }));
      expect(await locateBoard(image, 'tension-9', pause, installed)).toBeNull();
    }
    expect(prediction).toHaveBeenCalledTimes(8);
    // Each attempt has two original checks and at most three contrast checks.
    expect(refine).toHaveBeenCalledTimes(20);
  });

  it('propagates cancellation while sampling without starting the second network pass', async () => {
    prediction.mockResolvedValueOnce(sparse);
    const cancel = vi.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('Stopped'));
    await expect(locateBoard(image, 'moonboard-3', cancel, installed)).rejects.toThrow('Stopped');
    expect(prediction).toHaveBeenCalledOnce();
    expect(refine).not.toHaveBeenCalled();
  });
});
