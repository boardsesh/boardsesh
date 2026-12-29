import { expect, it } from 'vitest';
import { filedByAfter, isClimbers, readFiledBy, weakest } from '../filed-by';

it('reads only words that it knows', () => {
  expect(readFiledBy({ climb: 'log', label: 'auto', more: 1 })).toEqual({ climb: 'log', label: 'auto' });
  expect([undefined, null, 'user', {}, { climb: 'log' }, { climb: 'log', label: 'robot' }].map(readFiledBy)).toEqual(
    Array(6).fill(null),
  );
});

it('sums up a video by what is worth the least', () => {
  expect(weakest({ climb: 'user', label: 'auto' })).toBe('auto');
  expect(weakest({ climb: 'log', label: 'user' })).toBe('log');
  expect(isClimbers({ climb: 'user', label: 'log' })).toBe(false);
});

it('gives what an edit says to the climber, and leaves the rest', () => {
  const filedBy = { climb: 'log', label: 'auto' } as const;
  expect(filedByAfter({ filedBy }, { tickUuid: null })).toEqual({ filedBy: { climb: 'user', label: 'auto' } });
  expect(filedByAfter({ filedBy }, { postId: null })).toEqual({ filedBy });
  expect(filedByAfter({}, { outcome: 'send' })).toEqual({});
});
