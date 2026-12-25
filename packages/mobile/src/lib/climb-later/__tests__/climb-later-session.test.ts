import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { QueryClient } from '@tanstack/react-query';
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

import { startClimbLaterSession, toggleClimbLater } from '../climb-later-session';

const CLIMB = { boardType: 'kilter', climbUuid: 'one', angle: 40, isMirror: true };
const invalidateQueries = vi.fn();
const queryClient = { invalidateQueries } as unknown as QueryClient;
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
    expect(mocks.removeLocal).toHaveBeenCalledWith(mocks.database, 'viewer', save);
  });

  it('goes back when the phone could not write it', async () => {
    mocks.addLocal.mockRejectedValue(new Error('database is locked'));
    const tap = toggleClimbLater(CLIMB, 'player');
    await expect(tap?.saved).resolves.toBe(false);
    expect(isSaved()).toBe(false);
    expect(mocks.scheduleDrain).not.toHaveBeenCalled();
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

  it('refreshes the list once the server has it, and never the whole saved list', async () => {
    await toggleClimbLater(CLIMB, 'video')?.saved;
    const keys = invalidateQueries.mock.calls.map(([{ queryKey }]) => queryKey[0]);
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
