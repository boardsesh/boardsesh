import { QueryClient, type InfiniteData } from '@tanstack/react-query';
import type { SmartPlaylistResult, SmartPlaylistType } from '@boardsesh/graphql/operations/playlists';
import { describe, expect, it } from 'vitest';
import { removeClimbsFromSmartList, removeClimbFromSmartList, restoreClimbToSmartList } from '../smart-list-cache';
import { smartPlaylistQueryKey } from '../use-smart-playlist';

const keyOf = (smartPlaylistType: SmartPlaylistType) => smartPlaylistQueryKey({ smartPlaylistType, userId: 'u' });

function seed(client: QueryClient, type: SmartPlaylistType, pages: string[][]) {
  const total = pages.flat().length;
  client.setQueryData(keyOf(type), {
    pages: pages.map((uuids, index) => ({
      meta: { type, userId: 'u', userName: 'Climber', climbCount: total },
      climbs: uuids.map((uuid) => ({ uuid })),
      totalCount: total,
      unfilteredCount: null,
      hasMore: index < pages.length - 1,
    })),
    pageParams: pages.map((_, index) => index),
  });
}

function read(client: QueryClient, type: SmartPlaylistType) {
  const pages = client.getQueryData<InfiniteData<SmartPlaylistResult>>(keyOf(type))?.pages ?? [];
  return {
    uuids: pages.map((page) => page.climbs.map((climb) => climb.uuid)),
    count: pages[0]?.meta.climbCount,
    hasMore: pages.at(-1)?.hasMore,
  };
}

describe('the cached pages of a hand-kept smart list', () => {
  it('takes a climb off Climb later and leaves the same climb on another list', () => {
    const client = new QueryClient();
    seed(client, 'FIVE_STARS', [['a', 'b']]);
    seed(client, 'CLIMB_LATER', [['b', 'c']]);

    removeClimbFromSmartList(client, 'CLIMB_LATER', 'b');

    expect(read(client, 'CLIMB_LATER')).toMatchObject({ uuids: [['c']], count: 1 });
    expect(read(client, 'FIVE_STARS')).toMatchObject({ uuids: [['a', 'b']], count: 2 });
  });

  it('puts back only what was taken off, once, and says whether it did', () => {
    const client = new QueryClient();
    seed(client, 'CLIMB_LATER', [['b', 'c']]);
    removeClimbFromSmartList(client, 'CLIMB_LATER', 'b');

    expect(restoreClimbToSmartList(client, 'CLIMB_LATER', 'c')).toBe(false);
    expect(restoreClimbToSmartList(client, 'CLIMB_LATER', 'b')).toBe(true);
    expect(restoreClimbToSmartList(client, 'CLIMB_LATER', 'b')).toBe(false);

    expect(read(client, 'CLIMB_LATER')).toMatchObject({ uuids: [['b', 'c']], count: 2 });
  });

  it('drops many climbs from every page of one list at once, and never brings one of them back', () => {
    const client = new QueryClient();
    seed(client, 'FIVE_STARS', [['a', 'b']]);
    seed(client, 'CLIMB_LATER', [
      ['b', 'c'],
      ['d', 'e'],
    ]);
    removeClimbFromSmartList(client, 'CLIMB_LATER', 'c');

    removeClimbsFromSmartList(client, 'CLIMB_LATER', new Set(['b', 'c', 'd', 'not listed']));

    expect(read(client, 'CLIMB_LATER')).toMatchObject({ uuids: [[], ['e']], count: 1 });
    expect(restoreClimbToSmartList(client, 'CLIMB_LATER', 'c')).toBe(false);
    expect(read(client, 'FIVE_STARS').uuids).toEqual([['a', 'b']]);
  });
});
