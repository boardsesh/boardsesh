import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, type InfiniteData } from '@tanstack/react-query';
import { climbLaterStore, type ClimbLaterSave } from '@boardsesh/climb-actions';
import { ADD_CLIMB_LATER, CLEAR_CLIMB_LATER, REMOVE_CLIMB_LATER } from '@boardsesh/graphql/operations';
import type { SmartPlaylistResult } from '@boardsesh/graphql/operations/playlists';

const mocks = vi.hoisted(() => ({
  database: null as object | null,
  request: vi.fn(),
  removeLocal: vi.fn(),
  clearLocal: vi.fn(),
}));
vi.mock('../../../db', () => ({ getDatabaseHandle: () => mocks.database }));
vi.mock('../../../hooks/climb-later-offline-writes', () => ({
  addClimbLaterLocal: vi.fn(async () => undefined),
  climbLaterAddKey: ({ climbUuid }: { climbUuid: string }) => `add:${climbUuid}`,
  removeClimbLaterLocal: mocks.removeLocal,
  clearClimbLaterLocal: mocks.clearLocal,
}));
vi.mock('../../../hooks/use-offline-mutations', () => ({ scheduleDrain: vi.fn() }));
vi.mock('../../../offline/offline-write-transport', () => ({ offlineWriteFetch: vi.fn() }));
vi.mock('../../analytics', () => ({ track: vi.fn() }));
vi.mock('../../graphql/client', () => ({ getHttpClient: () => ({ request: mocks.request }) }));

import { clearClimbLater, putOnClimbLater, startClimbLaterSession, takeOffClimbLater } from '../climb-later-session';

const LIST_KEY = ['smartPlaylist', 'CLIMB_LATER', 'viewer'];
const saveOf = (climbUuid: string, hour: number): ClimbLaterSave => ({
  boardType: 'kilter',
  climbUuid,
  angle: 40,
  isMirror: false,
  savedAt: `2026-12-01T${hour}:00:00.000Z`,
});
const SAVES = [saveOf('one', 12), saveOf('two', 11), saveOf('three', 10)];
const rowOf = (save: ClimbLaterSave) => ({ boardType: save.boardType, climbUuid: save.climbUuid });

let queryClient: QueryClient;
let end: () => void;

function cacheList(uuids: string[]) {
  queryClient.setQueryData(LIST_KEY, {
    pages: [
      {
        meta: { type: 'CLIMB_LATER', userId: 'viewer', userName: 'Climber', climbCount: uuids.length },
        climbs: uuids.map((uuid) => ({ uuid })),
        totalCount: uuids.length,
        hasMore: false,
      },
    ],
    pageParams: [0],
  });
}
const listed = () =>
  queryClient
    .getQueryData<InfiniteData<SmartPlaylistResult>>(LIST_KEY)
    ?.pages.flatMap((page) => page.climbs.map(({ uuid }) => uuid));
const replaceSaves = (saves: ClimbLaterSave[]) => climbLaterStore.replaceAll(saves, climbLaterStore.getWriteStamp());

beforeEach(() => {
  mocks.database = {};
  mocks.request.mockReset().mockResolvedValue({ clearClimbLater: true });
  mocks.removeLocal.mockReset().mockResolvedValue(undefined);
  mocks.clearLocal.mockReset().mockResolvedValue(undefined);
  queryClient = new QueryClient();
  end = startClimbLaterSession({ userId: 'viewer', queryClient, offlineEnabled: () => mocks.database !== null });
  replaceSaves(SAVES);
  cacheList(['one', 'two', 'three']);
});
afterEach(() => end());

describe('Remove and Undo', () => {
  it('drops the row at once, and Undo puts the same save back in the same place', async () => {
    const taken = takeOffClimbLater(rowOf(SAVES[1]), 'list');
    expect(listed()).toEqual(['one', 'three']);
    expect(taken?.removed).toEqual(SAVES[1]);
    await taken?.tap.saved;
    expect(mocks.removeLocal).toHaveBeenCalledWith(mocks.database, 'viewer', [SAVES[1]]);

    putOnClimbLater(taken!.removed, 'list');
    expect(listed()).toEqual(['one', 'two', 'three']);
    expect(climbLaterStore.getSaves().map(({ climbUuid }) => climbUuid)).toEqual(['one', 'two', 'three']);
  });

  it('puts the row back when the phone could not write the removal', async () => {
    mocks.removeLocal.mockRejectedValue(new Error('database is locked'));
    const onFailure = vi.fn();
    const taken = takeOffClimbLater(rowOf(SAVES[0]), 'list', onFailure);
    await expect(taken?.tap.saved).resolves.toBe(false);
    expect(listed()).toEqual(['one', 'two', 'three']);
    expect(onFailure).toHaveBeenCalledWith('failed');
  });

  it('takes off a climb the phone knows no save of, and never saves it instead', async () => {
    cacheList(['one', 'from-server']);
    mocks.database = null;
    const taken = takeOffClimbLater({ boardType: 'kilter', climbUuid: 'from-server' }, 'list');
    expect(taken?.tap.action).toBe('removed');
    expect(listed()).toEqual(['one']);
    await taken?.tap.saved;
    // No time: the server takes it off whenever it was saved, duplicates included.
    expect(mocks.request.mock.calls).toEqual([
      [REMOVE_CLIMB_LATER, { input: { boardType: 'kilter', climbUuid: 'from-server', savedAt: undefined } }],
    ]);
  });

  it('puts such a climb back when the server never got the removal', async () => {
    cacheList(['one', 'from-server']);
    mocks.database = null;
    mocks.request.mockRejectedValue(new Error('no connection'));
    await takeOffClimbLater({ boardType: 'kilter', climbUuid: 'from-server' }, 'list')?.tap.saved;
    await Promise.resolve();
    expect(listed()).toEqual(['one', 'from-server']);
  });
});

describe('the list follows the saves', () => {
  it('when a climb is sent, and when that send is deleted', () => {
    replaceSaves([SAVES[0], SAVES[2]]);
    expect(listed()).toEqual(['one', 'three']);
    replaceSaves(SAVES);
    expect(listed()).toEqual(['one', 'two', 'three']);
  });

  it('by reading again for a climb its pages never held', () => {
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries');
    replaceSaves([saveOf('new', 13), ...SAVES]);
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['smartPlaylist', 'CLIMB_LATER'] });
  });

  it('without a read for the first saves of the account, or once it has ended', () => {
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries');
    end();
    end = startClimbLaterSession({ userId: 'next', queryClient, offlineEnabled: () => true });
    replaceSaves([saveOf('new', 13)]);
    expect(invalidate).not.toHaveBeenCalled();
    end();
    replaceSaves([]);
    expect(listed()).toEqual(['one', 'two', 'three']);
  });
});

describe('Clear list', () => {
  it('asks the server first, for everything up to the newest save, then empties the phone', async () => {
    // Saved on a phone whose clock is ahead: still part of "all of them".
    const ahead = { ...saveOf('ahead', 12), savedAt: '2099-01-01T00:00:00.000Z' };
    replaceSaves([ahead, ...SAVES]);
    mocks.request.mockImplementation(async () => {
      expect(mocks.clearLocal).not.toHaveBeenCalled();
      return { clearClimbLater: true };
    });
    await clearClimbLater();
    expect(mocks.request.mock.calls).toEqual([[CLEAR_CLIMB_LATER, { savedBefore: ahead.savedAt }]]);
    expect(mocks.clearLocal).toHaveBeenCalledWith(mocks.database, 'viewer', ahead.savedAt);
    expect(listed()).toEqual([]);
  });

  it('leaves the phone as it was when the server did not clear', async () => {
    mocks.request.mockRejectedValue(new Error('no connection'));
    await expect(clearClimbLater()).rejects.toThrow('no connection');
    expect(mocks.clearLocal).not.toHaveBeenCalled();
    expect(listed()).toEqual(['one', 'two', 'three']);
    expect(climbLaterStore.getSaves()).toHaveLength(3);
  });

  it('goes out behind a save that is still on its way to the server', async () => {
    mocks.database = null;
    let answerSave: (reply: object) => void = () => undefined;
    mocks.request.mockImplementationOnce(() => new Promise((resolve) => (answerSave = resolve)));
    const tap = putOnClimbLater(saveOf('new', 13), 'list');
    const cleared = clearClimbLater();
    const sent = () => mocks.request.mock.calls.map(([query]) => query);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(sent()).toEqual([ADD_CLIMB_LATER]);
    answerSave({});
    await Promise.all([tap?.saved, cleared]);
    expect(sent()).toEqual([ADD_CLIMB_LATER, CLEAR_CLIMB_LATER]);
    expect(listed()).toEqual([]);
  });

  it('leaves the next account alone when the climber switched meanwhile', async () => {
    mocks.request.mockImplementation(async () => {
      end();
      end = startClimbLaterSession({ userId: 'next', queryClient, offlineEnabled: () => true });
      return { clearClimbLater: true };
    });
    await clearClimbLater();
    expect(mocks.clearLocal).not.toHaveBeenCalled();
  });
});
