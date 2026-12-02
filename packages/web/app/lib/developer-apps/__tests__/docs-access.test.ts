import { describe, expect, it } from 'vite-plus/test';
import { getDeveloperDocsState } from '../docs-access';

describe('getDeveloperDocsState', () => {
  it.each([
    [undefined, 'unavailable'],
    ['', 'unavailable'],
    ['off', 'unavailable'],
    ['hold', 'unavailable'],
    ['opne', 'unavailable'],
    ['allowlist', 'invitation'],
    [' Allowlist ', 'invitation'],
    ['open', 'open'],
    ['OPEN', 'open'],
  ])('reads %j as %s', (mode, state) => {
    expect(getDeveloperDocsState(mode)).toBe(state);
  });
});
