import { beforeEach, describe, expect, it, vi } from 'vitest';
import { findPanelEdges, locateBoard } from '@boardsesh/active-holds';
import { getCreateBoardHolds } from '../../create-board-holds';
import { autoLineUp, layoutPoint } from '../auto-line-up';
import { isSoundLineUp, spotsInFrame, spotsOf } from '../board-line-up';
import type { LitHoldTarget } from '../lit-targets';

vi.mock('@boardsesh/active-holds', () => ({ locateBoard: vi.fn(), findPanelEdges: vi.fn() }));

const kilter = (sizeId: number): LitHoldTarget => {
  const config = { boardName: 'kilter' as const, layoutId: 1, sizeId, setIds: '1,20', angle: 40 };
  const geometry = getCreateBoardHolds({ ...config, setIds: [1, 20] })!;
  return { board: { config, name: 'Gym', key: 'gym' }, generation: 1, geometry, rows: null, label: 'Gym' };
};

const signal = new AbortController().signal;
const image = { width: 500, height: 1000, data: new Uint8ClampedArray(500 * 1000 * 4) };
const match = { fit: [0.4, 0, 0.05, 0, 0.7, 0.2, 0, 0, 1], confident: true, score: 0.8 };

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(locateBoard).mockResolvedValue(match);
});

describe('putting the selected holds in an upright video frame', () => {
  it('uses both axes in units of frame width and leaves kickboard holds out of the fit', async () => {
    const target = kilter(10);
    const result = await autoLineUp(image, target, signal);
    expect(result?.confident).toBe(true);
    expect(isSoundLineUp(result!.lineUp)).toBe(true);
    const [, layout, , installed] = vi.mocked(locateBoard).mock.calls[0];
    expect(layout).toBe('kilter-1');
    expect(installed.length).toBeLessThan(target.geometry.holdTargets.length);
    expect(installed.every(([, v]) => v < 1)).toBe(true);
    const projected = spotsInFrame(result!.lineUp, spotsOf(target.geometry.holdTargets));
    for (const [index, hold] of target.geometry.holdTargets.entries()) {
      const [u, v] = layoutPoint(target, hold);
      expect(projected[index * 3]).toBeCloseTo(0.1 + 0.8 * u, 5);
      expect(projected[index * 3 + 1]).toBeCloseTo(0.4 + 1.4 * v, 5);
    }
  });

  it('picks visible interior handles for a cropped panel', async () => {
    vi.mocked(locateBoard).mockResolvedValue({ ...match, fit: [0.9, 0, -0.18, 0, 1.3, -0.16, 0.1, 0.2, 1] });
    const target = kilter(8);
    const result = await autoLineUp(image, target, signal);
    expect(isSoundLineUp(result!.lineUp)).toBe(true);
    for (const [x, y] of result!.lineUp.frame) {
      expect(x).toBeGreaterThanOrEqual(0.025);
      expect(x).toBeLessThanOrEqual(0.975);
      expect(y).toBeGreaterThanOrEqual(0.025);
      expect(y).toBeLessThanOrEqual(1.975);
    }
  });

  it('keeps extensions editable and avoids anchoring to unverified extra rows', async () => {
    const target = kilter(7);
    const result = await autoLineUp(image, target, signal);
    expect(result?.confident).toBe(false);
    expect(result?.lineUp.frame.every(([, y]) => y >= 0.4)).toBe(true);
  });

  it('returns no grid for a match off camera or an unrecognised scene', async () => {
    vi.mocked(locateBoard)
      .mockResolvedValueOnce({ ...match, fit: [1, 0, 5, 0, 1, 4, 0, 0, 1] })
      .mockResolvedValueOnce(null);
    expect(await autoLineUp(image, kilter(10), signal)).toBeNull();
    expect(await autoLineUp(image, kilter(10), signal)).toBeNull();
    expect(findPanelEdges).not.toHaveBeenCalled();
  });

  it('ignores an aborted inference even if it returns a confident result', async () => {
    const controller = new AbortController();
    const pending = autoLineUp(image, kilter(10), controller.signal);
    controller.abort();
    expect(await pending).toBeNull();
    expect(await autoLineUp(image, kilter(10), controller.signal)).toBeNull();
    expect(locateBoard).toHaveBeenCalledOnce();
  });

  it('removes the MoonBoard artwork margins before checking panel edges', async () => {
    const config = { boardName: 'moonboard' as const, layoutId: 1, sizeId: 1, setIds: '1', angle: 40 };
    const geometry = getCreateBoardHolds({ ...config, setIds: [1] })!;
    const target: LitHoldTarget = {
      board: { config, name: 'Gym', key: 'gym' },
      generation: 1,
      geometry,
      rows: 18,
      label: 'Gym',
      allowedIds: new Set(geometry.holdTargets.map(({ id }) => id)),
      lattice: geometry.holdTargets,
    };
    vi.mocked(locateBoard).mockResolvedValue(undefined);
    vi.mocked(findPanelEdges).mockReturnValue({
      quad: [
        [0, 0],
        [500, 0],
        [500, 1000],
        [0, 1000],
      ],
      score: 1,
    });
    const result = await autoLineUp(image, target, signal);
    expect(result?.confident).toBe(false);
    expect(result?.lineUp.frame[0][0]).toBeCloseTo(0.5 / 11);
    expect(result?.lineUp.frame[0][1]).toBeCloseTo(1 / 18);
    const map = vi.mocked(findPanelEdges).mock.calls[0][1];
    expect(map.holdTargets.find(({ id }) => id === 188)?.cy).toBeCloseTo(0.5 / 18);
  });
});
