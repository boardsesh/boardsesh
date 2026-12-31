import { expect, it } from 'vitest';
import type { Attempt } from '../../types';
import { doneTiles, savedIds, tileColumns } from '../done-rows';
import type { FiledItem } from '../filed-videos';

const clip = (id: string, recordedAt: number) => ({ id, recordedAt }) as Attempt;
const filed = (id: string): FiledItem => ({
  id,
  reason: { key: 'bulk.logged' },
  isDoubted: false,
  doubtReason: null,
  trimmedMs: null,
});

it('has every saved video, in the order it was filmed, and knows which were filed without a tap', () => {
  const tiles = doneTiles([clip('late', 30), clip('early', 10), clip('between', 20)], [filed('late'), filed('gone')]);
  expect(tiles.map((tile) => [tile.clip.id, tile.filed?.id ?? null])).toEqual([
    ['early', null],
    ['between', null],
    ['late', 'late'],
  ]);
});

it.each([
  ['three on a phone', 361, 1, 3],
  ['three on the smallest phone', 288, 1, 3],
  ['more on a wide window', 640, 1, 4],
  ['fewer when large text needs the room', 361, 1.6, 2],
  ['one for the largest text', 361, 3, 1],
  ['one before anything is measured', -32, 1, 1],
])('puts %s beside each other', (_, width, fontScale, columns) => {
  expect(tileColumns(width, 12, fontScale)).toBe(columns);
});

it('counts what is in the library', () => {
  expect(savedIds(['a', 'b', 'a', 'c'], [{ id: 'b' }])).toEqual(['a', 'c']);
});
