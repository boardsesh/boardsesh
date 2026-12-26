import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient } from '@tanstack/react-query';
import { climbLaterStore } from '@boardsesh/climb-actions';
import { ADD_FAVORITE, REMOVE_FAVORITE } from '@boardsesh/graphql/operations/favorites';

const mocks = vi.hoisted(() => ({
  database: null as object | null,
  request: vi.fn(),
  addLocal: vi.fn(),
  removeLocal: vi.fn(),
  scheduleDrain: vi.fn(),
  track: vi.fn(),
}));
vi.mock('../../../db', () => ({ getDatabaseHandle: () => mocks.database }));
vi.mock('../../../hooks/favorite-offline-writes', () => ({
  addFavoriteLocal: mocks.addLocal,
  removeFavoriteLocal: mocks.removeLocal,
}));
vi.mock('../../../hooks/use-offline-mutations', () => ({ scheduleDrain: mocks.scheduleDrain }));
vi.mock('../../../offline/offline-write-transport', () => ({ offlineWriteFetch: vi.fn() }));
vi.mock('../../analytics', () => ({ track: mocks.track }));
vi.mock('../../graphql/client', () => ({ getHttpClient: () => ({ request: mocks.request }) }));

import { localClimbLaterQueryKey, myClimbLaterQueryKey } from '../climb-later-query-keys';
import { startClimbLaterSession, toggleClimbLater } from '../climb-later-session';

const CLIMB = { boardType: 'kilter', climbUuid: 'one', angle: 40, isMirror: false };
const FAVORITE = { boardName: 'kilter', climbUuid: 'one', angle: 40 };
const queryClient = new QueryClient();
const invalidateQueries = vi.spyOn(queryClient, 'invalidateQueries');
const isSaved = () => climbLaterStore.getSave(CLIMB) !== undefined;
const start = (userId = 'viewer', offline = false) =>
  startClimbLaterSession({ userId, queryClient, offlineEnabled: () => offline });
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

/** A request the test answers itself, one at a time. */
function heldRequests() {
  const held: { resolve: (reply: object) => void; reject: (error: Error) => void }[] = [];
  mocks.request.mockImplementation(() => new Promise((resolve, reject) => held.push({ resolve, reject })));
  return held;
}

let end: () => void;
beforeEach(() => {
  mocks.database = null;
  mocks.request.mockReset().mockResolvedValue({});
  mocks.addLocal.mockReset().mockResolvedValue(undefined);
  mocks.removeLocal.mockReset().mockResolvedValue(undefined);
  mocks.scheduleDrain.mockClear();
  mocks.track.mockClear();
  invalidateQueries.mockClear();
  end = start();
  climbLaterStore.replaceAll([], climbLaterStore.getWriteStamp());
});
afterEach(() => {
  end();
  vi.useRealTimers();
});

describe('a tap with the local database', () => {
  beforeEach(() => {
    end();
    end = start('viewer', true);
    climbLaterStore.replaceAll([], climbLaterStore.getWriteStamp());
    mocks.database = {};
  });

  it('shows at once, writes the climb as it is on screen and asks for a drain', async () => {
    const tap = toggleClimbLater(CLIMB, 'player');
    expect(isSaved()).toBe(true);
    expect(tap?.action).toBe('added');
    await expect(tap?.saved).resolves.toBe(true);
    expect(mocks.addLocal).toHaveBeenCalledWith(mocks.database, FAVORITE, {
      userId: 'viewer',
      savedAt: expect.stringMatching(/^\d{4}-.*\.\d{3}Z$/),
      canonicalUuid: undefined,
    });
    expect(mocks.scheduleDrain).toHaveBeenCalledOnce();
    expect(mocks.request).not.toHaveBeenCalled();
  });

  it('takes off the climb it saw', async () => {
    const save = { ...CLIMB, savedAt: '2026-12-01T10:00:00.000Z' };
    climbLaterStore.replaceAll([save], climbLaterStore.getWriteStamp());
    await toggleClimbLater(CLIMB, 'list')?.saved;
    expect(mocks.removeLocal).toHaveBeenCalledWith(mocks.database, FAVORITE, {
      userId: 'viewer',
      duplicateUuids: ['one'],
    });
  });

  it('goes back when the phone could not write it', async () => {
    mocks.addLocal.mockRejectedValue(new Error('database is locked'));
    const onFailure = vi.fn();
    const tap = toggleClimbLater(CLIMB, 'player', onFailure);
    await expect(tap?.saved).resolves.toBe(false);
    expect(isSaved()).toBe(false);
    expect(onFailure.mock.calls).toEqual([['failed']]);
    expect(mocks.scheduleDrain).not.toHaveBeenCalled();
  });

  it('removes every save of the climb, its duplicate’s too', async () => {
    const climbSave = { ...CLIMB, savedAt: '2026-12-01T10:00:00.000Z' };
    const duplicateSave = { ...CLIMB, climbUuid: 'old', canonicalUuid: 'one', savedAt: '2026-12-01T11:00:00.000Z' };
    climbLaterStore.replaceAll([climbSave, duplicateSave], climbLaterStore.getWriteStamp());
    await toggleClimbLater(CLIMB, 'list')?.saved;
    expect(mocks.removeLocal).toHaveBeenCalledWith(
      mocks.database,
      { ...FAVORITE, climbUuid: 'old' },
      { userId: 'viewer', duplicateUuids: ['old', 'one', 'one'] },
    );
    expect(isSaved()).toBe(false);
  });

  it('still knows which climb a duplicate stands for when it is saved again', async () => {
    const duplicate = { ...CLIMB, climbUuid: 'old', canonicalUuid: 'one', savedAt: '2026-12-01T11:00:00.000Z' };
    climbLaterStore.replaceAll([duplicate], climbLaterStore.getWriteStamp());
    await toggleClimbLater({ ...CLIMB, climbUuid: 'old' }, 'list')?.saved;
    await toggleClimbLater({ ...CLIMB, climbUuid: 'old' }, 'list')?.saved;
    expect(mocks.addLocal).toHaveBeenCalledWith(
      mocks.database,
      { ...FAVORITE, climbUuid: 'old' },
      expect.objectContaining({ canonicalUuid: 'one' }),
    );
    expect(climbLaterStore.getSaves()).toEqual([expect.objectContaining({ climbUuid: 'old', canonicalUuid: 'one' })]);
  });

  it('reads a new save back once it is written, to learn whether the climb was sent before', async () => {
    const reads = () => invalidateQueries.mock.calls.map(([filters]) => filters?.queryKey);
    mocks.addLocal.mockImplementation(async () =>
      expect(reads()).not.toContainEqual(localClimbLaterQueryKey('viewer')),
    );
    await toggleClimbLater(CLIMB, 'player')?.saved;
    expect(reads()).toContainEqual(localClimbLaterQueryKey('viewer'));
    expect(reads()).not.toContainEqual(myClimbLaterQueryKey('viewer'));
    invalidateQueries.mockClear();
    await toggleClimbLater(CLIMB, 'player')?.saved;
    expect(reads()).not.toContainEqual(localClimbLaterQueryKey('viewer'));
  });
});

describe('a tap without the local database', () => {
  it('sends a quick double tap in order', async () => {
    const held = heldRequests();
    const added = toggleClimbLater(CLIMB, 'video');
    const removed = toggleClimbLater(CLIMB, 'video');
    expect([added?.action, removed?.action]).toEqual(['added', 'removed']);
    expect(isSaved()).toBe(false);
    await flush();
    expect(mocks.request).toHaveBeenCalledTimes(1);

    held[0].resolve({});
    await flush();
    // No time in either: the server dates a favourite itself.
    expect(mocks.request.mock.calls).toEqual([
      [ADD_FAVORITE, { input: FAVORITE }],
      [REMOVE_FAVORITE, { input: FAVORITE }],
    ]);
    held[1].resolve({});
    await expect(removed?.saved).resolves.toBe(true);
    expect(isSaved()).toBe(false);
  });

  it('sends taps on two rows of one climb in order, whichever uuid each names', async () => {
    const held = heldRequests();
    const older = { ...CLIMB, savedAt: '2026-12-01T09:00:00.000Z' };
    const newer = { ...CLIMB, climbUuid: 'old', canonicalUuid: 'one', savedAt: '2026-12-01T10:00:00.000Z' };
    climbLaterStore.replaceAll([older, newer], climbLaterStore.getWriteStamp());
    // The remove names the duplicate, its newest save. The save names the tapped row.
    const written = [1, 2, 3].map(async () => toggleClimbLater(CLIMB, 'list')?.saved);
    const sent = () => mocks.request.mock.calls.map(([query, { input }]) => [query, input.climbUuid]);
    await flush();
    expect(sent()).toEqual([[REMOVE_FAVORITE, 'old']]);
    held[0].resolve({});
    await flush();
    expect(sent().slice(1)).toEqual([[ADD_FAVORITE, 'one']]);
    held[1].resolve({});
    await flush();
    expect(sent().slice(2)).toEqual([[REMOVE_FAVORITE, 'one']]);
    held[2].resolve({});
    expect(await Promise.all(written)).toEqual([true, true, true]);
    expect(isSaved()).toBe(false);
  });

  it('keeps the newest tap when an old one fails late', async () => {
    const held = heldRequests();
    const written = [1, 2, 3].map(async () => toggleClimbLater(CLIMB, 'video')?.saved);
    await flush();
    held[0].reject(new Error('timed out'));
    await flush();
    held[1].resolve({});
    await flush();
    held[2].resolve({});
    expect(await Promise.all(written)).toEqual([true, true, true]);
    expect(isSaved()).toBe(true);
  });

  it('goes back and says so when the write was lost', async () => {
    const onFailure = vi.fn();
    mocks.request.mockRejectedValueOnce(new Error('timed out'));
    await expect(toggleClimbLater(CLIMB, 'video', onFailure)?.saved).resolves.toBe(false);
    expect(isSaved()).toBe(false);
    expect(onFailure.mock.calls).toEqual([['failed']]);
  });

  it('saves a climb whose angle nobody knows at 0, which no board stands at', async () => {
    await toggleClimbLater({ boardType: 'kilter', climbUuid: 'one' }, 'video')?.saved;
    expect(mocks.request).toHaveBeenCalledWith(ADD_FAVORITE, { input: { ...FAVORITE, angle: 0 } });
    expect(climbLaterStore.getSave(CLIMB)?.angle).toBeNull();
  });

  it('sends one remove for a climb and its duplicate: the server takes both off', async () => {
    const savedAt = '2026-12-01T10:00:00.000Z';
    const older = { ...CLIMB, climbUuid: 'old', canonicalUuid: 'one', savedAt: '2026-12-01T09:00:00.000Z' };
    climbLaterStore.replaceAll([{ ...CLIMB, savedAt }, older], climbLaterStore.getWriteStamp());
    await toggleClimbLater({ boardType: 'kilter', climbUuid: 'old' }, 'list')?.saved;
    expect(mocks.request.mock.calls).toEqual([[REMOVE_FAVORITE, { input: FAVORITE }]]);
  });

  it('refreshes the list once the server has it, and reads the new save back', async () => {
    await toggleClimbLater(CLIMB, 'video')?.saved;
    const keys = invalidateQueries.mock.calls.map(([filters]) => filters?.queryKey?.[0]);
    expect(keys).toContain('smartPlaylist');
    expect(keys).toContain(myClimbLaterQueryKey('viewer')[0]);
  });
});

describe('the account', () => {
  it('leaves nothing behind when it signs out, and a queued write is not sent as the next one', async () => {
    const held = heldRequests();
    const first = toggleClimbLater(CLIMB, 'video');
    const second = toggleClimbLater(CLIMB, 'video');
    await flush();
    end();
    expect(climbLaterStore.getSaves()).toEqual([]);
    expect(climbLaterStore.getStatus()).toBe('loading');

    end = start('next');
    held[0].resolve({});
    await Promise.all([first?.saved, second?.saved]);
    expect(mocks.request).toHaveBeenCalledTimes(1);
    expect(climbLaterStore.getSaves()).toEqual([]);
  });

  it('is not ended by the clean-up of the one before it', () => {
    const endFirst = end;
    end = start('next');
    endFirst();
    expect(toggleClimbLater(CLIMB, 'player')).not.toBeNull();
  });
});

describe('nothing to do', () => {
  it('signed out, or on a server without Climb later', () => {
    climbLaterStore.markUnsupported();
    expect(toggleClimbLater(CLIMB, 'player')).toBeNull();
    end();
    expect(toggleClimbLater(CLIMB, 'player')).toBeNull();
    expect(mocks.track).not.toHaveBeenCalled();
    expect(isSaved()).toBe(false);
  });
});

it('counts a tap by what it did and where, and nothing about the climb', async () => {
  await toggleClimbLater(CLIMB, 'session')?.saved;
  expect(mocks.track.mock.calls).toEqual([['Climb Later Toggled', { action: 'added', source: 'session' }]]);
});
