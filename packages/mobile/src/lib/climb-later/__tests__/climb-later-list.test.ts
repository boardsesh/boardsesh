import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { onlineManager, QueryClient, type InfiniteData } from '@tanstack/react-query';
import { climbLaterStore, type ClimbLaterSave } from '@boardsesh/climb-actions';
import { ADD_CLIMB_LATER, CLEAR_CLIMB_LATER, REMOVE_CLIMB_LATER } from '@boardsesh/graphql/operations';
import type { SmartPlaylistResult } from '@boardsesh/graphql/operations/playlists';

const mocks = vi.hoisted(() => ({
  database: null as object | null,
  request: vi.fn(),
  addLocal: vi.fn(async () => undefined),
  removeLocal: vi.fn(),
  clearLocal: vi.fn(async () => false),
  isDraining: vi.fn(() => false),
}));
vi.mock('@boardsesh/offline-sync', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@boardsesh/offline-sync')>()),
  isDraining: mocks.isDraining,
}));
vi.mock('../../../db', () => ({ getDatabaseHandle: () => mocks.database }));
vi.mock('../../../hooks/climb-later-offline-writes', () => ({
  addClimbLaterLocal: mocks.addLocal,
  climbLaterAddKey: ({ climbUuid }: { climbUuid: string }) => `add:${climbUuid}`,
  removeClimbLaterLocal: mocks.removeLocal,
  clearClimbLaterLocal: mocks.clearLocal,
}));
vi.mock('../../../hooks/use-offline-mutations', () => ({ scheduleDrain: vi.fn() }));
vi.mock('../../../offline/offline-write-transport', () => ({ offlineWriteFetch: vi.fn() }));
vi.mock('../../analytics', () => ({ track: vi.fn() }));
vi.mock('../../graphql/client', () => ({ getHttpClient: () => ({ request: mocks.request }) }));

import { publishMutationDeliveryEvent } from '../../../offline/mutation-delivery-store';
import { getClimbLaterClearState } from '../climb-later-clear-state';
import {
  clearClimbLater,
  putOnClimbLater,
  startClimbLaterSession,
  takeOffClimbLater,
  toggleClimbLater,
} from '../climb-later-session';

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

function cacheList(uuids: string[], fromPhone: { notOnPhoneCount?: number } = {}) {
  queryClient.setQueryData(LIST_KEY, {
    pages: [
      {
        meta: { type: 'CLIMB_LATER', userId: 'viewer', userName: 'Climber', climbCount: uuids.length },
        climbs: uuids.map((uuid) => ({ uuid })),
        totalCount: uuids.length,
        hasMore: false,
        ...fromPhone,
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
  mocks.addLocal.mockClear();
  mocks.removeLocal.mockReset().mockResolvedValue(undefined);
  mocks.clearLocal.mockReset().mockResolvedValue(false);
  queryClient = new QueryClient();
  end = startClimbLaterSession({ userId: 'viewer', queryClient, offlineEnabled: () => mocks.database !== null });
  replaceSaves(SAVES);
  cacheList(['one', 'two', 'three']);
});
afterEach(() => {
  end();
  onlineManager.setOnline(true);
});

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

describe('an Undo that comes too late', () => {
  const saveAgain = { ...rowOf(SAVES[1]), angle: 25, isMirror: true };

  it('leaves a climb alone that was saved again since', async () => {
    const taken = takeOffClimbLater(rowOf(SAVES[1]), 'list');
    await taken?.tap.saved;
    await toggleClimbLater(saveAgain, 'list')?.saved;
    const newer = climbLaterStore.getSave(SAVES[1]);
    mocks.addLocal.mockClear();
    expect(putOnClimbLater(taken!.removed, 'list')).toBeNull();
    expect(climbLaterStore.getSave(SAVES[1])).toBe(newer);
    expect(newer).toMatchObject({ angle: 25, isMirror: true });
    expect(mocks.addLocal).not.toHaveBeenCalled();
  });

  it.each([
    ['in SQLite', {}],
    ['on the server', null],
  ])("never saves one account's climb for the next, %s", async (_where, database) => {
    mocks.database = database;
    const taken = takeOffClimbLater(rowOf(SAVES[1]), 'list');
    await taken?.tap.saved;
    mocks.request.mockClear();
    end();
    end = startClimbLaterSession({ userId: 'next', queryClient, offlineEnabled: () => mocks.database !== null });
    replaceSaves([]);
    expect(putOnClimbLater(taken!.removed, 'list')).toBeNull();
    expect(climbLaterStore.getCount()).toBe(0);
    expect(mocks.addLocal).not.toHaveBeenCalled();
    expect(mocks.request).not.toHaveBeenCalled();
  });

  it('still works when the same climber was signed in again meanwhile', () => {
    const taken = takeOffClimbLater(rowOf(SAVES[1]), 'list');
    end();
    end = startClimbLaterSession({ userId: 'viewer', queryClient, offlineEnabled: () => true });
    replaceSaves([]);
    expect(putOnClimbLater(taken!.removed, 'list')?.action).toBe('added');
  });
});

describe('reading the list again after a tap', () => {
  const listReads = (spy: { mock: { calls: unknown[][] } }) =>
    spy.mock.calls.filter(([filters]) => (filters as { queryKey: string[] }).queryKey[1] === 'CLIMB_LATER').length;

  it('happens with no signal once the tap is in SQLite, so the next page skips no climb', async () => {
    onlineManager.setOnline(false);
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries');
    mocks.removeLocal.mockImplementation(async () => expect(listReads(invalidate)).toBe(0));
    const taken = takeOffClimbLater(rowOf(SAVES[1]), 'list');
    expect(await taken?.tap.saved).toBe(true);
    expect(listReads(invalidate)).toBe(1);
    await putOnClimbLater(taken!.removed, 'list')?.saved;
    expect(listReads(invalidate)).toBe(2);
  });

  it('waits online until the server has heard of it, so an Undone row does not go and come back', async () => {
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries');
    const taken = takeOffClimbLater(rowOf(SAVES[1]), 'list');
    await taken?.tap.saved;
    await putOnClimbLater(taken!.removed, 'list')?.saved;
    expect(listReads(invalidate)).toBe(0);
    expect(listed()).toEqual(['one', 'two', 'three']);
  });

  it('happens on a weak signal too, when the request failed and the rows came from the phone', async () => {
    cacheList(['one', 'two', 'three'], { notOnPhoneCount: 0 });
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries');
    await takeOffClimbLater(rowOf(SAVES[1]), 'list')?.tap.saved;
    expect(listReads(invalidate)).toBe(1);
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
    expect(getClimbLaterClearState()).toBe('idle');
    expect(mocks.clearLocal).not.toHaveBeenCalled();
    expect(listed()).toEqual(['one', 'two', 'three']);
    expect(climbLaterStore.getSaves()).toHaveLength(3);
  });

  it('goes out behind a save that is still on its way to the server', async () => {
    mocks.database = null;
    let answerSave: (reply: object) => void = () => undefined;
    mocks.request.mockImplementationOnce(() => new Promise((resolve) => (answerSave = resolve)));
    const tap = toggleClimbLater(rowOf(saveOf('new', 13)), 'list');
    const cleared = clearClimbLater();
    const sent = () => mocks.request.mock.calls.map(([query]) => query);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(sent()).toEqual([ADD_CLIMB_LATER]);
    answerSave({});
    await Promise.all([tap?.saved, cleared]);
    expect(sent()).toEqual([ADD_CLIMB_LATER, CLEAR_CLIMB_LATER]);
    expect(listed()).toEqual([]);
  });

  const deliver = (operation: string, refusedWith?: string) =>
    publishMutationDeliveryEvent(
      { tableName: 'user_climb_later', operation, idempotencyKey: 'key', status: 'acknowledged', refusedWith },
      ({ error }) => {
        throw error;
      },
    );
  const clearsSent = () => mocks.request.mock.calls.filter(([query]) => query === CLEAR_CLIMB_LATER);

  it('clears the server again, up to the same time, when the outbox sent a save in between', async () => {
    mocks.clearLocal.mockImplementation(async () => {
      deliver('create');
      return false;
    });
    await clearClimbLater();
    const [first, second, ...rest] = clearsSent();
    expect(second).toEqual(first);
    expect(rest).toEqual([]);
    expect(listed()).toEqual([]);
  });

  it('clears once when nothing was saved in between', async () => {
    mocks.clearLocal.mockImplementation(async () => {
      deliver('delete');
      deliver('create', 'CLIMB_LATER_FULL');
      return false;
    });
    await clearClimbLater();
    deliver('create');
    expect(clearsSent()).toHaveLength(1);
  });

  // With the real outbox behind it: climb-later-clear-drain.test.
  it('clears again when saves were waiting, also when their drain has just ended', async () => {
    mocks.clearLocal.mockResolvedValue(true);
    await expect(clearClimbLater()).resolves.toBe('cleared');
    expect(clearsSent()).toHaveLength(2);
  });

  it.each([
    ['the last clear fails', () => mocks.request.mockResolvedValueOnce({}).mockRejectedValueOnce(new Error('gone'))],
    ['the phone cannot write', () => mocks.clearLocal.mockRejectedValueOnce(new Error('database is locked'))],
  ])('never says it did not clear when only %s, and stays open for another try', async (_what, breakIt) => {
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries');
    mocks.clearLocal.mockResolvedValue(true);
    breakIt();
    await expect(clearClimbLater()).resolves.toBe('unfinished');
    expect(getClimbLaterClearState()).toBe('unfinished');
    expect(listed()).toEqual([]);
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['smartPlaylist', 'CLIMB_LATER'] });
    await expect(clearClimbLater()).resolves.toBe('cleared');
    expect(getClimbLaterClearState()).toBe('idle');
  });

  it('leaves the next account alone when the climber switched meanwhile', async () => {
    mocks.request.mockImplementation(async () => {
      end();
      end = startClimbLaterSession({ userId: 'next', queryClient, offlineEnabled: () => true });
      return { clearClimbLater: true };
    });
    await expect(clearClimbLater()).resolves.toBe('abandoned');
    expect(mocks.clearLocal).not.toHaveBeenCalled();
    expect(getClimbLaterClearState()).toBe('idle');
  });

  it('does not keep the next account from an Undo, or offer it a second try', async () => {
    mocks.clearLocal.mockRejectedValueOnce(new Error('database is locked'));
    await clearClimbLater();
    end();
    expect(getClimbLaterClearState()).toBe('idle');
  });
});
