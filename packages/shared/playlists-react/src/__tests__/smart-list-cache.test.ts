import { QueryClient, type InfiniteData } from '@tanstack/react-query';
import type { SmartPlaylistResult } from '@boardsesh/graphql/operations/playlists';
import { describe, expect, it } from 'vitest';
import {
  emptySmartList,
  removeClimbFromSmartList,
  restoreClimbToSmartList,
  type HandKeptSmartList,
} from '../smart-list-cache';
import { smartPlaylistQueryKey } from '../use-smart-playlist';

const keyOf = (smartPlaylistType: HandKeptSmartList) => smartPlaylistQueryKey({ smartPlaylistType, userId: 'u' });

function seed(client: QueryClient, type: HandKeptSmartList, pages: string[][]) {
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

function read(client: QueryClient, type: HandKeptSmartList) {
  const pages = client.getQueryData<InfiniteData<SmartPlaylistResult>>(keyOf(type))?.pages ?? [];
  return {
    uuids: pages.map((page) => page.climbs.map((climb) => climb.uuid)),
    count: pages[0]?.meta.climbCount,
    hasMore: pages.at(-1)?.hasMore,
  };
}

describe('the cached pages of a hand-kept smart list', () => {
  it('takes a climb off Climb later and leaves the same climb on Liked', () => {
    const client = new QueryClient();
    seed(client, 'LIKED_CLIMBS', [['a', 'b']]);
    seed(client, 'CLIMB_LATER', [['b', 'c']]);

    removeClimbFromSmartList(client, 'CLIMB_LATER', 'b');

    expect(read(client, 'CLIMB_LATER')).toMatchObject({ uuids: [['c']], count: 1 });
    expect(read(client, 'LIKED_CLIMBS')).toMatchObject({ uuids: [['a', 'b']], count: 2 });
  });

  it('puts back only what was taken off that list, and says whether it did', () => {
    const client = new QueryClient();
    seed(client, 'LIKED_CLIMBS', [['a', 'b']]);
    seed(client, 'CLIMB_LATER', [['b', 'c']]);
    removeClimbFromSmartList(client, 'CLIMB_LATER', 'b');

    expect(restoreClimbToSmartList(client, 'LIKED_CLIMBS', 'b')).toBe(false);
    expect(restoreClimbToSmartList(client, 'CLIMB_LATER', 'b')).toBe(true);
    expect(restoreClimbToSmartList(client, 'CLIMB_LATER', 'b')).toBe(false);

    expect(read(client, 'CLIMB_LATER')).toMatchObject({ uuids: [['b', 'c']], count: 2 });
  });

  it('empties one list, all its pages, and never brings a removed climb back to it', () => {
    const client = new QueryClient();
    seed(client, 'LIKED_CLIMBS', [['a']]);
    seed(client, 'CLIMB_LATER', [['b', 'c'], ['d']]);
    removeClimbFromSmartList(client, 'CLIMB_LATER', 'c');

    emptySmartList(client, 'CLIMB_LATER');

    expect(read(client, 'CLIMB_LATER')).toEqual({ uuids: [[]], count: 0, hasMore: false });
    expect(restoreClimbToSmartList(client, 'CLIMB_LATER', 'c')).toBe(false);
    expect(read(client, 'LIKED_CLIMBS').uuids).toEqual([['a']]);
  });
});
