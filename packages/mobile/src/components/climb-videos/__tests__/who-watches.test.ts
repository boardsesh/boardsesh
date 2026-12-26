import { expect, it } from 'vitest';
import { opensUpTo } from '../who-watches';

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
  expect(opensUpTo(from, to)).toBe(opens);
});
