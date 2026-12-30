import { expect, it } from 'vitest';
import { climb } from '../../check-questions/__tests__/import';
import { copiesMade, filedRows, savedIds } from '../done-rows';
import type { FiledItem } from '../filed-videos';

const filed = (id: string, name: string, over = {}): FiledItem => ({
  id,
  project: climb(name, { tickUuid: 'log ' + id, ...over }),
  outcome: 'try',
  reason: { key: 'bulk.logged' },
  isDoubted: false,
  doubtReason: null,
  trimmedMs: null,
});

it('puts the videos of a climb together, whichever log they are on', () => {
  const rows = filedRows([filed('a', 'one'), filed('b', 'two'), filed('c', 'one'), filed('d', 'one', { angle: 45 })]);
  expect(
    rows.map((row) => (row.type === 'climb' ? row.project.climbName : [row.key, row.isFirst, row.isLast])),
  ).toEqual(['one', ['a', true, false], ['c', false, true], 'two', ['b', true, true], 'one', ['d', true, true]]);
});

it('counts what is in the library and takes room', () => {
  expect(savedIds(['a', 'b', 'a', 'c'], [{ id: 'b' }])).toEqual(['a', 'c']);
  expect(copiesMade({ access: 2, room: 1 })).toBe(3);
  expect(copiesMade({})).toBe(0);
});
