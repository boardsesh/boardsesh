import { describe, expect, it } from 'vitest';
import { buildHoldFilterOptions } from '@boardsesh/climb-filters';
import { markLayers, toggleMark } from '../mark-layers';

const holds = [1, 2, 3].map((id) => ({ id, cx: id * 10, cy: id * 100, r: 5 }));
const options = buildHoldFilterOptions('kilter');

describe('the marks over the video', () => {
  it('are drawn together when they mean the same, and apart when one is left out', () => {
    const layers = markLayers(
      holds,
      { 1: { ANY: 'include' }, 2: { ANY: 'include' }, 3: { ANY: 'exclude' }, 99: { ANY: 'include' } },
      options,
    );
    expect(layers.map(({ isExcluded, spots }) => [isExcluded, spots])).toEqual([
      [false, [10, 100, 5, 20, 200, 5]],
      [true, [30, 300, 5]],
    ]);
  });

  it('are two rings, one in the other, for a hold that is marked as two things', () => {
    const layers = markLayers(holds, { 1: { STARTING: 'include', FINISH: 'include' } }, options);
    expect(new Set(layers.map(({ color }) => color)).size).toBe(2);
    expect(layers[1].spots[2]).toBeLessThan(layers[0].spots[2]);
  });
});

describe('a tap on a hold', () => {
  it('marks it, takes that off again, and leaves the others', () => {
    const one = toggleMark({}, 1, 'ANY', 'include');
    const two = toggleMark(one, 2, 'FINISH', 'include');
    expect(two).toEqual({ 1: { ANY: 'include' }, 2: { FINISH: 'include' } });
    expect(toggleMark(two, 1, 'ANY', 'include')).toEqual({ 2: { FINISH: 'include' } });
    expect(toggleMark(one, 1, 'ANY', 'exclude')).toEqual({ 1: { ANY: 'exclude' } });
  });
});
