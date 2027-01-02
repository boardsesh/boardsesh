import type { SessionDetailTick } from '@boardsesh/shared-schema';
import { describe, expect, it } from 'vitest';
import { sessionBoardsLabel } from '../session-boards';
import { sessionDuration } from '../session-duration';

const log = (boardType: string, layoutId: number, sizeId: number) =>
  ({ boardType, layoutId, renderBoard: { layoutId, sizeId, setIds: [1] } }) as unknown as SessionDetailTick;
const label = (ticks: SessionDetailTick[], gymName: string | null = 'The Boulder Barn') =>
  sessionBoardsLabel({ boardTypes: [...new Set(ticks.map(({ boardType }) => boardType))], gymName, ticks });

describe('sessionBoardsLabel', () => {
  it('has the size of a board that the server knows', () => {
    expect(label([log('kilter', 1, 10), log('kilter', 1, 10)])).toBe('Kilter 12×12');
  });

  it('leaves out a size that is a guess', () => {
    expect(label([log('kilter', 1, 10)], null)).toBe('Kilter Original');
    expect(label([log('kilter', 1, 10), log('kilter', 1, 7)])).toBe('Kilter Original');
  });

  it('names every board once', () => {
    expect(label([log('kilter', 1, 10), log('tension', 10, 6), log('kilter', 1, 10)])).toBe(
      'Kilter Original · Tension 2 Mirror',
    );
  });

  it('names the brand of a session without logs', () => {
    expect(sessionBoardsLabel({ boardTypes: ['kilter'], gymName: 'The Boulder Barn', ticks: [] })).toBe('Kilter');
  });
});

it.each([
  [null, null],
  [0, null],
  [-3, null],
  [42, '42m'],
  [60, '1h'],
  [102, '1h 42m'],
])('says %s minutes as %s', (minutes, words) => {
  expect(sessionDuration(minutes)).toBe(words);
});
