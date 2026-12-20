import { describe, expect, it } from 'vitest';
import type { TFunction } from 'i18next';
import type { Playlist } from '@boardsesh/graphql/operations/playlists';
import { libraryRowMeta, librarySourceFromParam } from '../library-source';

const t = ((key: string, options?: Record<string, unknown>) =>
  `${key}${options ? JSON.stringify(options) : ''}`) as unknown as TFunction<'playlists'>;

function playlist(overrides: Partial<Playlist> = {}): Playlist {
  return {
    id: '1',
    uuid: 'p-1',
    boardType: 'kilter',
    layoutId: 1,
    name: 'Tuesday power',
    isPublic: true,
    createdAt: '2026-01-01',
    updatedAt: '2026-01-01',
    climbCount: 14,
    userRole: 'owner',
    followerCount: 0,
    isFollowedByMe: false,
    isPinnedByMe: false,
    ...overrides,
  };
}

describe('librarySourceFromParam', () => {
  it('reads the param in any case and falls back to All', () => {
    expect(librarySourceFromParam('saved')).toBe('SAVED');
    expect(librarySourceFromParam(['OWNED'])).toBe('OWNED');
    expect(librarySourceFromParam(undefined)).toBe('ALL');
    expect(librarySourceFromParam('pinned')).toBe('ALL');
  });
});

describe('libraryRowMeta', () => {
  it('names the board on an owned row', () => {
    expect(libraryRowMeta(playlist(), t)).toBe(
      'save.rowMeta{"climbs":"detail.climbCount{\\"count\\":14}","board":"Kilter Original"}',
    );
  });

  it("adds the creator on someone else's playlist", () => {
    expect(
      libraryRowMeta(
        playlist({
          userRole: 'viewer',
          creator: { userId: 'sam', displayName: 'Sam' },
          layoutName: 'Kilter Board Original',
        }),
        t,
      ),
    ).toContain('save.rowMetaBy{"climbs":"detail.climbCount{\\"count\\":14}","board":"Kilter Original","name":"Sam"}');
  });
});
