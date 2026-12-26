import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { onlineManager, QueryClient, type InfiniteData } from '@tanstack/react-query';
import { climbLaterStore, type ClimbLaterSave } from '@boardsesh/climb-actions';
import { REMOVE_FAVORITE } from '@boardsesh/graphql/operations/favorites';
import type { SmartPlaylistResult } from '@boardsesh/graphql/operations/playlists';

const mocks = vi.hoisted(() => ({
  database: null as object | null,
  request: vi.fn(),
  addLocal: vi.fn(async () => undefined),
  removeLocal: vi.fn(),
}));
vi.mock('../../../db', () => ({ getDatabaseHandle: () => mocks.database }));
vi.mock('../../../hooks/favorite-offline-writes', () => ({
  addFavoriteLocal: mocks.addLocal,
  removeFavoriteLocal: mocks.removeLocal,
}));
vi.mock('../../../hooks/use-offline-mutations', () => ({ scheduleDrain: vi.fn() }));
vi.mock('../../../offline/offline-write-transport', () => ({ offlineWriteFetch: vi.fn() }));
vi.mock('../../analytics', () => ({ track: vi.fn() }));
vi.mock('../../graphql/client', () => ({ getHttpClient: () => ({ request: mocks.request }) }));

import { putOnClimbLater, startClimbLaterSession, takeOffClimbLater, toggleClimbLater } from '../climb-later-session';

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
  mocks.request.mockReset().mockResolvedValue({});
  mocks.addLocal.mockClear();
  mocks.removeLocal.mockReset().mockResolvedValue(undefined);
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
    expect(mocks.removeLocal).toHaveBeenCalledWith(
      mocks.database,
      { boardName: 'kilter', climbUuid: 'two', angle: 40 },
      { userId: 'viewer', duplicateUuids: ['two'] },
    );

    await putOnClimbLater(taken!.removed, 'list')?.saved;
    // With its own time, so SQLite has it in the same place.
    expect(mocks.addLocal).toHaveBeenCalledWith(
      mocks.database,
      { boardName: 'kilter', climbUuid: 'two', angle: 40 },
      { userId: 'viewer', savedAt: SAVES[1].savedAt, canonicalUuid: undefined },
    );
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
    expect(mocks.request.mock.calls).toEqual([
      [REMOVE_FAVORITE, { input: { boardName: 'kilter', climbUuid: 'from-server', angle: 0 } }],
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
  const saveAgain = { ...rowOf(SAVES[1]), angle: 25 };

  it('leaves a climb alone that was saved again since', async () => {
    const taken = takeOffClimbLater(rowOf(SAVES[1]), 'list');
    await taken?.tap.saved;
    await toggleClimbLater(saveAgain, 'list')?.saved;
    const newer = climbLaterStore.getSave(SAVES[1]);
    mocks.addLocal.mockClear();
    expect(putOnClimbLater(taken!.removed, 'list')).toBeNull();
    expect(climbLaterStore.getSave(SAVES[1])).toBe(newer);
    expect(newer).toMatchObject({ angle: 25 });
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
    spy.mock.calls.filter(([filters]) => (filters as { queryKey?: string[] }).queryKey?.[1] === 'CLIMB_LATER').length;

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
  it('when a climb is sent: its row stays where it is', () => {
    climbLaterStore.noteTick({ boardType: 'kilter', climbUuid: 'two' }, { status: 'send' });
    expect(climbLaterStore.getSentCount()).toBe(1);
    expect(listed()).toEqual(['one', 'two', 'three']);
  });

  it('when several go at once, on another phone', () => {
    replaceSaves([SAVES[1]]);
    expect(listed()).toEqual(['two']);
  });

  it('when a climb goes, and when it is saved again', () => {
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
