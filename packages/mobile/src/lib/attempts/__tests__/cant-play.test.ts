import { describe, expect, it } from 'vitest';
import type { LibraryAccess, LibraryErrorCode } from '../../../../modules/video-intake/src/library-contract';
import { canRemove, troubleOf, type Trouble } from '../cant-play';
import type { LinkState } from '../types';

describe('why a linked video can not play', () => {
  it.each<[LibraryErrorCode, LinkState | undefined, LibraryAccess, Trouble]>([
    ['gone', 'gone', 'all', 'gone'],
    // On a phone that shows us only a selection, a deleted video and one that left it look the same.
    ['gone', 'gone', 'limited', 'choose'],
    ['access', 'access', 'limited', 'choose'],
    ['access', 'access', 'unasked', 'ask'],
    ['access', 'access', 'denied', 'settings'],
    ['access', 'access', 'blocked', 'blocked'],
    ['access', 'access', 'all', 'broken'],
    ['gone', 'unmatched', 'all', 'find'],
    ['gone', 'unmatched', 'limited', 'find'],
    // A new iPhone can find its own videos once it may look.
    ['gone', 'unmatched', 'unasked', 'ask'],
    ['gone', 'unmatched', 'denied', 'settings'],
    ['cloud', 'here', 'all', 'cloud'],
    ['offline', 'here', 'limited', 'offline'],
    ['full', 'here', 'all', 'full'],
    ['unreadable', 'here', 'all', 'broken'],
    ['busy', 'here', 'limited', 'broken'],
  ])('%s, link %s, access %s: %s', (code, link, access, trouble) => {
    expect(troubleOf(code, link, access)).toBe(trouble);
  });

  it('offers Remove only where the video may never come back', () => {
    const all: Trouble[] = [
      'ask',
      'settings',
      'blocked',
      'choose',
      'find',
      'gone',
      'cloud',
      'offline',
      'full',
      'broken',
    ];
    expect(all.filter(canRemove)).toEqual(['choose', 'find', 'gone']);
  });
});
