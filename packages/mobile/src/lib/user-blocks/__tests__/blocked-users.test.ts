import { QueryClient, QueryObserver } from '@tanstack/react-query';
import { ClientError } from 'graphql-request';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const server = vi.hoisted(() => ({
  blockUser: vi.fn(async (_id: string) => true),
  unblockUser: vi.fn(async (_id: string) => true),
  reported: vi.fn(),
}));
const signedIn = vi.hoisted(() => ({ as: 1 }));
vi.mock('../user-block-requests', () => server);
vi.mock('../../auth-store', () => ({
  captureAuthCredentialGeneration: () => signedIn.as,
  isAuthCredentialGenerationCurrent: (account: number) => account === signedIn.as,
}));
vi.mock('../../error-reporting', () => ({ reportHandledError: server.reported }));

import { goneVideos } from '../../climb-videos/gone-videos';
import { block, blockedUsersKey, unblock } from '../blocked-users';
import type { BlockedUser } from '../user-block-requests';

const sam = { id: 'sam', displayName: 'Sam', avatarUrl: null };
const kim: BlockedUser = { id: 'kim', displayName: 'Kim', avatarUrl: null, blockedAt: '2026-12-01T10:00:00.000Z' };
const LIST = blockedUsersKey(1);
const refused = (code: string) => async () => {
  const errors = [{ message: code, extensions: { code } }];
  throw Object.assign(new Error(code), { response: { status: 200, errors } });
};

let client = new QueryClient();
const names = () => client.getQueryData<BlockedUser[]>(LIST)?.map(({ id }) => id);
const isOld = (key: readonly unknown[]) => client.getQueryState(key)?.isInvalidated;
/** A page that is on screen. It asks again as soon as it is told to. */
function onScreen(queryKey: readonly unknown[], ask: () => Promise<unknown>) {
  const observer = new QueryObserver(client, { queryKey, queryFn: ask, staleTime: Infinity, retry: false });
  return observer.subscribe(() => {});
}

beforeEach(() => {
  vi.resetAllMocks();
  server.blockUser.mockResolvedValue(true);
  server.unblockUser.mockResolvedValue(true);
  goneVideos.clear();
  signedIn.as = 1;
  client = new QueryClient();
  client.setQueryData(LIST, [kim]);
});

describe('blocking a climber', () => {
  it('puts them on the list, on top, and takes their videos off every screen', async () => {
    expect(await block(client, sam)).toBeNull();
    expect(server.blockUser).toHaveBeenCalledWith('sam');
    expect(names()).toEqual(['sam', 'kim']);
    expect(goneVideos.get().has('sam')).toBe(true);
    // Again, from another screen that did not know yet.
    await block(client, sam);
    expect(names()).toEqual(['sam', 'kim']);
  });

  it('asks again for everything they can be in, and leaves the rest alone', async () => {
    const everywhere = [
      ['climbVideos', 1, 'kilter', 'climb-1'],
      ['comments', 'climb-1'],
      ['activityFeed'],
      ['notifications'],
      ['searchUsers', 'sa'],
    ];
    for (const key of [...everywhere, ['grades', 'kilter'], ['localTicks']]) {
      client.setQueryData(key, []);
    }
    await block(client, sam);
    expect(everywhere.map(isOld)).toEqual(everywhere.map(() => true));
    expect([isOld(['grades', 'kilter']), isOld(['localTicks'])]).toEqual([false, false]);
  });

  it('forgets their own pages, so none of them shows for a moment on the next visit', async () => {
    client.setQueryData(['publicProfile', 'sam'], { displayName: 'Sam' });
    client.setQueryData(['ascents', { userId: 'sam' }], []);
    client.setQueryData(['publicProfile', 'kim'], { displayName: 'Kim' });
    await block(client, sam);
    expect(client.getQueryData(['publicProfile', 'sam'])).toBeUndefined();
    expect(client.getQueryData(['ascents', { userId: 'sam' }])).toBeUndefined();
    expect(client.getQueryData(['publicProfile', 'kim'])).toBeDefined();
  });

  it('drops an answer from before the block that comes in late', async () => {
    client.setQueryData(['activityFeed'], ['kim']);
    let answer = (_feed: string[]) => {};
    const before = client.fetchQuery({
      queryKey: ['activityFeed'],
      queryFn: () => new Promise<string[]>((resolve) => (answer = resolve)),
    });
    before.catch(() => {});
    await block(client, sam);
    answer(['sam', 'kim']);
    await before.catch(() => {});
    expect(client.getQueryData(['activityFeed'])).toEqual(['kim']);
  });

  it.each([
    ['BLOCK_LIMIT_REACHED', 'limit', 0],
    ['NOT_FOUND', 'gone', 0],
    ['RATE_LIMITED', 'busy', 0],
    ['INTERNAL_SERVER_ERROR', 'failed', 1],
  ])('changes nothing after %s', async (code, trouble, reports) => {
    server.blockUser.mockImplementation(refused(code));
    client.setQueryData(['activityFeed'], ['sam']);
    expect(await block(client, sam)).toBe(trouble);
    expect([names(), goneVideos.get().size, isOld(['activityFeed'])]).toEqual([['kim'], 0, false]);
    expect(server.reported).toHaveBeenCalledTimes(reports);
  });

  it('tells Sentry nothing of whom, when it fails', async () => {
    const answer = { status: 200, errors: [{ message: 'no', extensions: { code: 'INTERNAL_SERVER_ERROR' } }] };
    server.blockUser.mockRejectedValue(
      new ClientError(answer as never, { query: 'mutation', variables: { id: 'sam' } }),
    );
    expect(await block(client, sam)).toBe('failed');
    const [error] = server.reported.mock.calls[0] as [Error];
    expect(error.message).toBe('GraphQL request failed: INTERNAL_SERVER_ERROR');
    expect(JSON.stringify([error, error.stack])).not.toContain('sam');
  });
});

describe('unblocking a climber', () => {
  it('takes them off the list and lets their videos back in', async () => {
    goneVideos.hide(['kim', 'video-1']);
    expect(await unblock(client, 'kim')).toBeNull();
    expect([names(), [...goneVideos.get()]]).toEqual([[], ['video-1']]);
  });

  it('has their open page as it is now before they are off the list, or it would look private', async () => {
    const order: string[] = [];
    client.setQueryData(['publicProfile', 'kim'], { canViewActivity: false });
    const stop = onScreen(['publicProfile', 'kim'], async () => {
      order.push(`asked while ${names()?.length} are blocked`);
      return { canViewActivity: true };
    });
    await unblock(client, 'kim');
    stop();
    expect(order[0]).toBe('asked while 1 are blocked');
    expect(client.getQueryData(['publicProfile', 'kim'])).toEqual({ canViewActivity: true });
    expect(names()).toEqual([]);
  });

  it('leaves them blocked when it did not work', async () => {
    goneVideos.hide(['kim']);
    server.unblockUser.mockImplementation(refused('INTERNAL_SERVER_ERROR'));
    expect(await unblock(client, 'kim')).toBe('failed');
    expect([names(), goneVideos.get().has('kim')]).toEqual([['kim'], true]);
  });
});

describe('an account that signs in before the server has answered', () => {
  const switchAccounts = async () => {
    signedIn.as = 2;
    return true;
  };
  beforeEach(() => {
    client.setQueryData(blockedUsersKey(2), [kim]);
    client.setQueryData(['activityFeed'], ['sam', 'kim']);
    client.setQueryData(['publicProfile', 'sam'], { displayName: 'Sam' });
    goneVideos.hide(['kim']);
  });
  const theirs = () => client.getQueryData<BlockedUser[]>(blockedUsersKey(2))?.map(({ id }) => id);

  it('keeps its own list, videos and pages after a block', async () => {
    server.blockUser.mockImplementation(switchAccounts);
    expect(await block(client, sam)).toBeNull();
    expect([theirs(), [...goneVideos.get()], isOld(['activityFeed'])]).toEqual([['kim'], ['kim'], false]);
    expect(client.getQueryData(['publicProfile', 'sam'])).toBeDefined();
  });

  it('keeps them after an unblock', async () => {
    server.unblockUser.mockImplementation(switchAccounts);
    expect(await unblock(client, 'kim')).toBeNull();
    expect([theirs(), [...goneVideos.get()], isOld(['activityFeed'])]).toEqual([['kim'], ['kim'], false]);
  });
});
