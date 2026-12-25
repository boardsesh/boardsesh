import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient } from '@tanstack/react-query';
import { climbLaterStore } from '@boardsesh/climb-actions';
import { ADD_CLIMB_LATER, REMOVE_CLIMB_LATER } from '@boardsesh/graphql/operations';

const mocks = vi.hoisted(() => ({
  database: null as object | null,
  request: vi.fn(),
  addLocal: vi.fn(),
  removeLocal: vi.fn(),
  scheduleDrain: vi.fn(),
  track: vi.fn(),
}));
vi.mock('../../../db', () => ({ getDatabaseHandle: () => mocks.database }));
vi.mock('../../../hooks/climb-later-offline-writes', () => ({
  addClimbLaterLocal: mocks.addLocal,
  removeClimbLaterLocal: mocks.removeLocal,
}));
vi.mock('../../../hooks/use-offline-mutations', () => ({ scheduleDrain: mocks.scheduleDrain }));
vi.mock('../../../offline/offline-write-transport', () => ({ offlineWriteFetch: vi.fn() }));
vi.mock('../../analytics', () => ({ track: mocks.track }));
vi.mock('../../graphql/client', () => ({ getHttpClient: () => ({ request: mocks.request }) }));

import { publishMutationDeliveryEvent } from '../../../offline/mutation-delivery-store';
import { startClimbLaterSession, toggleClimbLater } from '../climb-later-session';

const CLIMB = { boardType: 'kilter', climbUuid: 'one', angle: 40, isMirror: true };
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

const fullList = Object.assign(new Error('refused'), {
  response: { status: 200, errors: [{ extensions: { code: 'CLIMB_LATER_FULL' } }] },
});
/** What the drainer says when it is done with a queued save: the latest, unless told which. */
const deliver = (refusedWith?: string, tableName = 'user_climb_later', mutationId = mocks.addLocal.mock.calls.length) =>
  publishMutationDeliveryEvent(
    { tableName, operation: 'create', idempotencyKey: 'add:one', mutationId, status: 'acknowledged', refusedWith },
    ({ error }) => {
      throw error;
    },
  );

let end: () => void;
beforeEach(() => {
  mocks.database = null;
  mocks.request.mockReset().mockResolvedValue({});
  mocks.addLocal.mockReset().mockImplementation(async () => mocks.addLocal.mock.calls.length);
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
    expect(mocks.addLocal).toHaveBeenCalledWith(mocks.database, 'viewer', {
      ...CLIMB,
      savedAt: expect.stringMatching(/^\d{4}-.*\.\d{3}Z$/),
    });
    expect(mocks.scheduleDrain).toHaveBeenCalledOnce();
    expect(mocks.request).not.toHaveBeenCalled();
  });

  it('takes off the save it saw, by that save’s own time', async () => {
    const save = { ...CLIMB, savedAt: '2026-12-01T10:00:00.000Z' };
    climbLaterStore.replaceAll([save], climbLaterStore.getWriteStamp());
    await toggleClimbLater(CLIMB, 'list')?.saved;
    expect(mocks.removeLocal).toHaveBeenCalledWith(mocks.database, 'viewer', [save]);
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

  it('goes back and says the list is full once the queued save is refused', async () => {
    const onFailure = vi.fn();
    await toggleClimbLater(CLIMB, 'player', onFailure)?.saved;
    expect([isSaved(), onFailure.mock.calls]).toEqual([true, []]);
    deliver('CLIMB_LATER_FULL', 'user_favorites');
    expect(isSaved()).toBe(true);
    deliver('CLIMB_LATER_FULL');
    deliver('CLIMB_LATER_FULL');
    expect(isSaved()).toBe(false);
    expect(onFailure.mock.calls).toEqual([['full']]);
  });

  it.each([undefined, 'CLIMB_LATER_FULL'])(
    'tells the second save, whatever the late answer to the first',
    async (late) => {
      vi.useFakeTimers({ now: new Date('2026-12-01T10:00:00.000Z'), toFake: ['Date'] });
      const onFirst = vi.fn();
      const onSecond = vi.fn();
      await toggleClimbLater(CLIMB, 'player', onFirst)?.saved;
      await toggleClimbLater(CLIMB, 'player')?.saved;
      vi.setSystemTime(new Date('2026-12-01T10:00:05.000Z'));
      await toggleClimbLater(CLIMB, 'player', onSecond)?.saved;
      deliver(late, 'user_climb_later', 1);
      expect(isSaved()).toBe(true);
      deliver('CLIMB_LATER_FULL', 'user_climb_later', 2);
      expect(isSaved()).toBe(false);
      expect([onFirst.mock.calls, onSecond.mock.calls]).toEqual([[], [['full']]]);
    },
  );

  it('removes every save of the climb, its duplicate’s too', async () => {
    const climbSave = { ...CLIMB, savedAt: '2026-12-01T10:00:00.000Z' };
    const duplicateSave = { ...CLIMB, climbUuid: 'old', canonicalUuid: 'one', savedAt: '2026-12-01T11:00:00.000Z' };
    climbLaterStore.replaceAll([climbSave, duplicateSave], climbLaterStore.getWriteStamp());
    await toggleClimbLater(CLIMB, 'list')?.saved;
    expect(mocks.removeLocal).toHaveBeenCalledWith(mocks.database, 'viewer', [duplicateSave, climbSave]);
    expect(isSaved()).toBe(false);
  });

  it('says nothing once the save is delivered, taken off again, or another account’s', async () => {
    const onFailure = vi.fn();
    await toggleClimbLater(CLIMB, 'player', onFailure)?.saved;
    deliver();
    deliver('CLIMB_LATER_FULL');
    expect(isSaved()).toBe(true);

    await toggleClimbLater(CLIMB, 'player')?.saved;
    await toggleClimbLater(CLIMB, 'player', onFailure)?.saved;
    await toggleClimbLater(CLIMB, 'player')?.saved;
    deliver('CLIMB_LATER_FULL');

    await toggleClimbLater(CLIMB, 'player', onFailure)?.saved;
    end();
    end = start('next', true);
    climbLaterStore.replaceAll([{ ...CLIMB, savedAt: '2026-12-01T10:00:00.000Z' }], climbLaterStore.getWriteStamp());
    deliver('CLIMB_LATER_FULL');
    expect(isSaved()).toBe(true);
    expect(onFailure).not.toHaveBeenCalled();
  });
});

describe('a tap without the local database', () => {
  it('sends a quick double tap in order, the second naming the first', async () => {
    const held = heldRequests();
    const added = toggleClimbLater(CLIMB, 'video');
    const removed = toggleClimbLater(CLIMB, 'video');
    expect([added?.action, removed?.action]).toEqual(['added', 'removed']);
    expect(isSaved()).toBe(false);
    await flush();
    expect(mocks.request).toHaveBeenCalledTimes(1);

    held[0].resolve({});
    await flush();
    const [[addDocument, addVariables], [removeDocument, removeVariables]] = mocks.request.mock.calls;
    expect([addDocument, removeDocument]).toEqual([ADD_CLIMB_LATER, REMOVE_CLIMB_LATER]);
    expect(removeVariables).toEqual({
      input: { boardType: 'kilter', climbUuid: 'one', savedAt: addVariables.input.savedAt },
    });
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
    expect(sent()).toEqual([[REMOVE_CLIMB_LATER, 'old']]);
    held[0].resolve({});
    await flush();
    expect(sent().slice(1)).toEqual([[ADD_CLIMB_LATER, 'one']]);
    held[1].resolve({});
    await flush();
    expect(sent().slice(2)).toEqual([[REMOVE_CLIMB_LATER, 'one']]);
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

  it('goes back and says why: a full list, or a write that was lost', async () => {
    const onFailure = vi.fn();
    mocks.request.mockRejectedValueOnce(fullList).mockRejectedValueOnce(new Error('timed out'));
    await expect(toggleClimbLater(CLIMB, 'video', onFailure)?.saved).resolves.toBe(false);
    expect(isSaved()).toBe(false);
    await toggleClimbLater(CLIMB, 'video', onFailure)?.saved;
    expect(onFailure.mock.calls).toEqual([['full'], ['failed']]);
  });

  it('sends no time from a phone whose clock is years behind, for the save or the remove', async () => {
    vi.useFakeTimers({ now: new Date('1970-01-02T00:00:00.000Z'), toFake: ['Date'] });
    await toggleClimbLater(CLIMB, 'video')?.saved;
    await toggleClimbLater(CLIMB, 'video')?.saved;
    const inputs = mocks.request.mock.calls.map(([, { input }]) => input);
    expect(inputs.map(({ climbUuid, savedAt }) => [climbUuid, savedAt])).toEqual([
      ['one', undefined],
      ['one', undefined],
    ]);
  });

  it('sends one remove for a climb and its duplicate, with the time of the newest', async () => {
    const savedAt = '2026-12-01T10:00:00.000Z';
    const older = { ...CLIMB, climbUuid: 'old', canonicalUuid: 'one', savedAt: '2026-12-01T09:00:00.000Z' };
    climbLaterStore.replaceAll([{ ...CLIMB, savedAt }, older], climbLaterStore.getWriteStamp());
    await toggleClimbLater({ boardType: 'kilter', climbUuid: 'old' }, 'list')?.saved;
    expect(mocks.request.mock.calls).toEqual([
      [REMOVE_CLIMB_LATER, { input: { boardType: 'kilter', climbUuid: 'one', savedAt } }],
    ]);
  });

  it('refreshes the list once the server has it, and never the whole saved list', async () => {
    await toggleClimbLater(CLIMB, 'video')?.saved;
    const keys = invalidateQueries.mock.calls.map(([filters]) => filters?.queryKey?.[0]);
    expect(keys).toContain('smartPlaylist');
    expect(keys).not.toContain('myClimbLater');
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
