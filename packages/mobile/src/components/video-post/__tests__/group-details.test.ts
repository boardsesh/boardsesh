import { describe, expect, it } from 'vitest';
import { byBoard } from '../group-details';
import type { PlaceOnDetails } from '../SendDetails';

const SIZES = [
  { id: 6, label: '12×12' },
  { id: 7, label: '10×12' },
];
const send = (id: string, layoutId: number, chosenSizeId: number | null = null, boardName = 'tension') => ({
  id,
  name: id,
  place: {
    boardName,
    layoutId,
    boards: { boards: [], sizes: SIZES, chosenUuid: chosenSizeId === null ? undefined : null, chosenSizeId },
  } as unknown as PlaceOnDetails,
});
const ids = (sends: ReturnType<typeof send>[]) =>
  byBoard(
    sends,
    new Map([
      ['A', 'A,B'],
      ['B', 'A,B'],
    ]),
  ).map((group) => group.map(({ id }) => id));

describe('the rows with the boards', () => {
  it('is one for the same layout', () => expect(ids([send('A', 10), send('B', 10)])).toEqual([['A', 'B']]));

  // Tension Mirror and Tension Spray come in the same sizes, by the same ids, and a row names one layout.
  it.each([null, 6])('is one per layout, also when those share their sizes (%s picked)', (size) =>
    expect(ids([send('A', 10, size), send('B', 11, size)])).toEqual([['A'], ['B']]),
  );

  it('is one per type of board', () =>
    expect(ids([send('A', 10), send('B', 10, null, 'decoy')])).toEqual([['A'], ['B']]));
});
