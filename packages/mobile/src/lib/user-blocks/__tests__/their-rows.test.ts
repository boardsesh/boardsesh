import { QueryClient, QueryObserver } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../user-block-requests', () => ({ blockUser: async () => true, unblockUser: async () => true }));
vi.mock('../../auth-store', () => ({
  captureAuthCredentialGeneration: () => 1,
  isAuthCredentialGenerationCurrent: () => true,
}));
vi.mock('../../error-reporting', () => ({ reportHandledError: vi.fn() }));

import { block } from '../blocked-users';
import { dropTheirRows } from '../their-rows';

const sam = { id: 'sam', displayName: 'Sam', avatarUrl: null };
const by = (userId: string) => ({ uuid: `from-${userId}`, userId, body: 'Heel hook on the left.' });
const person = (id: string) => ({ id, displayName: id });
let client = new QueryClient();
const after = (key: readonly unknown[], answer: unknown) => {
  client.setQueryData(key, answer);
  dropTheirRows(client, 'sam');
  return client.getQueryData(key);
};

beforeEach(() => {
  client = new QueryClient();
});

describe('the rows of a climber who was blocked', () => {
  it('leave the thread on screen also when it can not be asked for again', async () => {
    const thread = ['comments', 'tick', 'tick-1'];
    client.setQueryData(thread, { comments: [by('sam'), by('kim')], totalCount: 2 });
    const ask = vi.fn(async () => {
      throw new Error('no signal');
    });
    const stop = new QueryObserver(client, {
      queryKey: thread,
      queryFn: ask,
      staleTime: Infinity,
      retry: false,
    }).subscribe(() => {});
    expect(await block(client, sam)).toBeNull();
    await vi.waitFor(() => expect(client.getQueryState(thread)?.status).toBe('error'));
    stop();
    expect(ask).toHaveBeenCalled();
    expect(client.getQueryData(thread)).toEqual({ comments: [by('kim')], totalCount: 2 });
  });

  it('leave a list, a list inside an answer, and every page of one', () => {
    expect(
      after(['privacyFollowRequests', 'me'], [{ requester: person('sam') }, { requester: person('kim') }]),
    ).toEqual([{ requester: person('kim') }]);
    expect(after(['followingClimbLogs', 'me'], { followingClimbAscents: { items: [by('sam'), by('kim')] } })).toEqual({
      followingClimbAscents: { items: [by('kim')] },
    });
    const rings = [
      { climber: { id: 'sam' }, videos: [] },
      { climber: { id: 'kim' }, videos: [] },
    ];
    expect(after(['crewVideoRings', 1], rings)).toEqual([rings[1]]);
    const pages = [{ crewFeed: { items: [by('kim'), by('sam')] } }, { crewFeed: { items: [by('sam')], cursor: null } }];
    expect(after(['crewFeed', 'me'], { pages, pageParams: [null, 'next'] })).toEqual({
      pages: [{ crewFeed: { items: [by('kim')] } }, { crewFeed: { items: [], cursor: null } }],
      pageParams: [null, 'next'],
    });
  });

  it('go whole, with everybody else in them', () => {
    const groups = [
      { uuid: 'both', actors: [person('kim'), person('sam')], commentBody: 'Nice.' },
      { uuid: 'kim', actors: [person('kim')], commentBody: null },
    ];
    expect(after(['notifications', 'grouped'], { pages: [{ groups }], pageParams: [0] })).toEqual({
      pages: [{ groups: [groups[1]] }],
      pageParams: [0],
    });
  });

  it.each([
    ['climbs', ['infiniteSearchClimbs', {}], { pages: [{ climbs: [{ uuid: 'climb-1', userId: 'sam' }] }] }],
    ['boards', ['myBoards', undefined], { boards: [{ uuid: 'board-1', ownerId: 'sam' }] }],
    ['a single notice', ['notifications', 'request', 'n-1'], { uuid: 'n-1', actors: [person('sam')] }],
    ['a list nobody asked for yet', ['comments', 'tick', 'tick-2'], undefined],
  ])('are left alone in %s', (_, key, answer) => {
    expect(after(key, answer)).toEqual(answer);
  });

  it('are forgotten with the reels of a climb, which do not say who added them', async () => {
    client.setQueryData(['betaLinks', 'kilter', 'climb-1'], { betaLinks: [{ link: 'https://example.com/reel' }] });
    await block(client, sam);
    expect(client.getQueryData(['betaLinks', 'kilter', 'climb-1'])).toBeUndefined();
  });
});
