import { expect, it } from 'vitest';
import { opensUpTo } from '../who-watches';

const OPEN = { enabled: true, isPrivate: false };
const PRIVATE = { enabled: true, isPrivate: true };

it.each([
  ['only_me', 'only_me', null],
  ['only_me', 'followers', 'followers'],
  ['only_me', 'public', 'public'],
  ['followers', 'only_me', null],
  ['followers', 'followers', null],
  ['followers', 'public', 'public'],
  ['public', 'public', null],
  ['public', 'followers', null],
  // Nobody knows whether these open it up, except where the next one is for them alone.
  ['public', 'unknown', 'unknown'],
  ['unknown', 'followers', 'followers'],
  ['unknown', 'public', 'public'],
  ['unknown', 'only_me', null],
] as const)('from a log for %s to one for %s: %s', (from, to, opens) => {
  expect(opensUpTo(OPEN, from, to)).toBe(opens);
});

it('is never more than the followers of a private account', () => {
  expect(opensUpTo(PRIVATE, 'followers', 'public')).toBeNull();
  expect(opensUpTo(PRIVATE, 'only_me', 'public')).toBe('followers');
});

it('asks when the account has not answered', () => {
  expect(opensUpTo(undefined, 'followers', 'public')).toBe('public');
});
