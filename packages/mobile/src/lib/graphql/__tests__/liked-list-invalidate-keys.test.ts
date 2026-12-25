import { describe, expect, it } from 'vitest';
import { TABLE_INVALIDATE_KEYS } from '@boardsesh/offline-sync';
import { SMART_PLAYLIST_COUNTS_QUERY_KEY, smartListKeyPrefix } from '@boardsesh/playlists-react';

// offline-sync spells these keys by hand (it cannot import playlists-react).
// If the owner of a key renames it, the drainer's invalidation silently stops
// matching and an un-liked climb comes back on the Liked list (#5304).
describe('user_favorites invalidation keys', () => {
  it('include the Liked list prefix and the library count key the readers build', () => {
    const keys = TABLE_INVALIDATE_KEYS.user_favorites;
    expect(keys).toContainEqual([...smartListKeyPrefix('LIKED_CLIMBS')]);
    expect(keys).toContainEqual([SMART_PLAYLIST_COUNTS_QUERY_KEY]);
  });
});

describe('user_climb_later invalidation keys', () => {
  it('include the Climb later list, so a save or a removal that lands refreshes it (#6002)', () => {
    expect(TABLE_INVALIDATE_KEYS.user_climb_later).toContainEqual([...smartListKeyPrefix('CLIMB_LATER')]);
    expect(TABLE_INVALIDATE_KEYS.boardsesh_ticks).toContainEqual([...smartListKeyPrefix('CLIMB_LATER')]);
  });
});
