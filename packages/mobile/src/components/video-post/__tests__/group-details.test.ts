import { describe, expect, it } from 'vitest';
import { byBoard, byWatchers, foldSends, sharedChoices } from '../group-details';
import type { PlaceOnDetails } from '../SendDetails';

const SIZES = [
  { id: 6, label: '12×12' },
  { id: 7, label: '10×12' },
];
type Given = { layoutId?: number; size?: number; board?: string | null; boardName?: string; boards?: string[] };
const send = (id: string, { layoutId = 10, size, board, boardName = 'tension', boards = [] }: Given = {}) => ({
  id,
  name: id,
  place: {
    boardName,
    layoutId,
    watchers: 'Everyone',
    boards: {
      boards: boards.map((uuid) => ({ uuid, seenBy: null })),
      sizes: boards.length > 0 ? null : SIZES,
      chosenUuid: size === undefined ? board : null,
      chosenSizeId: size ?? null,
      list: 'ready',
    },
  } as unknown as PlaceOnDetails,
});
const rows = (...sends: ReturnType<typeof send>[]) => byBoard(sends).map((group) => group.map(({ id }) => id).join(''));

describe('the rows with the boards', () => {
  it('is one while every send has the same answer, or none', () => {
    expect(rows(send('A'), send('B'))).toEqual(['AB']);
    expect(rows(send('A', { size: 6 }), send('B', { size: 6 }))).toEqual(['AB']);
  });

  it('is one per answer, in the order of the sends', () =>
    expect(rows(send('A', { size: 6 }), send('B'), send('C', { size: 6 }), send('D', { board: null }))).toEqual([
      'AC',
      'B',
      'D',
    ]));

  // Tension Mirror and Tension Spray come in the same sizes, by the same ids, and a row names one layout.
  it.each([undefined, 6])('is one per layout, also when those share their sizes (%s picked)', (size) =>
    expect(rows(send('A', { layoutId: 10, size }), send('B', { layoutId: 11, size }))).toEqual(['A', 'B']),
  );

  it('is one per type of board', () => expect(rows(send('A'), send('B', { boardName: 'decoy' }))).toEqual(['A', 'B']));

  it('asks about climbs together as long as there is something to pick for all of them', () =>
    expect(
      rows(send('A', { boards: ['x', 'home'] }), send('B', { boards: ['home'] }), send('C', { boards: ['x'] })),
    ).toEqual(['AB', 'C']));

  it('has no layouts for who can watch', () =>
    expect(byWatchers([send('A', { layoutId: 10 }), send('B', { layoutId: 11 })])).toHaveLength(1));
});

it('offers several sends only what fits all of them', () => {
  const of = (...sends: ReturnType<typeof send>[]) => sharedChoices(sends.map(({ place }) => place.boards!));
  const shared = of(send('A', { boards: ['x', 'home'] }), send('B', { boards: ['y', 'home'] }));
  expect(shared.boards.map(({ uuid }) => uuid)).toEqual(['home']);
  expect(of(send('A'), send('B')).sizes).toEqual(SIZES);
});

describe('a long list of sends', () => {
  const sends = (count: number, changes: Record<number, object> = {}) =>
    Array.from({ length: count }, (_, index) => ({ id: String(index), problem: null, place: null, ...changes[index] }));
  const ids = (list: readonly { id: string }[]) => list.map(({ id }) => Number(id));

  it('shows four of four, and the first three of more', () => {
    expect(foldSends(sends(4), false).folded).toEqual([]);
    const { shown, folded } = foldSends(sends(12), false);
    expect([ids(shown), folded.length]).toEqual([[0, 1, 2], 9]);
    expect(foldSends(sends(12), true).folded).toEqual([]);
  });

  it('never hides one with something to say or to answer', () => {
    const { shown } = foldSends(
      sends(12, { 5: { problem: 'gone' }, 8: { place: { problem: 'grade' } }, 9: { place: { newLog: {} } } }),
      false,
    );
    expect(ids(shown)).toEqual([0, 1, 2, 5, 8, 9]);
  });
});
