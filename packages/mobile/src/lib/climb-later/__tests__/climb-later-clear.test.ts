// Clear list and Remove sent climbs over the real outbox: the real drainer and
// SQLite, against a slow server that dates favourites itself and knows the logbook.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { InfiniteQueryObserver, onlineManager, QueryClient, type InfiniteData } from '@tanstack/react-query';
import { climbLaterStore } from '@boardsesh/climb-actions';
import { CLEAR_CLIMB_LATER_LIST, GET_CLIMB_LATER_CLEAR_PREVIEW } from '@boardsesh/graphql/operations';
import type { SmartPlaylistResult } from '@boardsesh/graphql/operations/playlists';
import { enqueue, runMigrations, stampLocalUserId } from '@boardsesh/offline-sync';
import { __resetDrainerStateForTests, createTestDatabase, type TestSqliteDb } from '@boardsesh/offline-sync/testing';

const mocks = vi.hoisted(() => ({ read: vi.fn(), write: vi.fn(), report: vi.fn(), offline: true }));
let db: TestSqliteDb;
vi.mock('../../../db', () => ({ getDatabaseHandle: () => db }));
vi.mock('react-native', () => ({
  Platform: { OS: 'ios', select: (options: { ios?: unknown }) => options.ios },
  AppState: { currentState: 'active', addEventListener: () => ({ remove: vi.fn() }) },
}));
vi.mock('../../auth-store', () => ({
  captureAuthCredentialGeneration: () => 0,
  getAuthToken: async () => 'token',
  isAuthCredentialGenerationCurrent: () => true,
}));
vi.mock('../../jwt-user-id', () => ({ userIdFromJwt: () => 'viewer' }));
vi.mock('../../connectivity/connectivity-store', () => ({
  confirmBackendAvailability: async () => true,
  getConnectivitySnapshot: () => ({ effectiveOffline: false }),
  refreshDeviceState: vi.fn(),
  subscribeConnectivity: () => () => {},
}));
vi.mock('../../release-context', () => ({ readMobileReleaseContext: () => ({}) }));
vi.mock('../../analytics', () => ({ track: vi.fn() }));
vi.mock('../../error-reporting', () => ({ reportHandledError: mocks.report, addErrorBreadcrumb: vi.fn() }));
vi.mock('../../graphql/client', () => ({
  getHttpClient: () => ({ request: mocks.read }),
  getOfflineSyncHttpClient: () => ({ request: mocks.write }),
}));
vi.mock('../../../offline/outbox-store', () => ({ notifyOutboxChanged: vi.fn() }));
vi.mock('../../../offline/mirror-written-tick', () => ({ acknowledgeTickWrite: vi.fn() }));

import { scheduleDrain } from '../../../hooks/use-offline-mutations';
import { offlineWriteFetch } from '../../../offline/offline-write-transport';
import {
  CLEAR_WAIT_LIMIT_MS,
  clearClimbLater,
  planClimbLaterClear,
  type ClimbLaterClearPlan,
} from '../climb-later-clear';
import { isClimbLaterCounting } from '../climb-later-clear-state';
import { putOnClimbLater, startClimbLaterSession, takeOffClimbLater, toggleClimbLater } from '../climb-later-session';

type WriteInput = { uuid?: string; climbUuid: string; status?: string };
type Scope = 'ALL' | 'SENT';
type ClearInput = { scope: Scope; savedBefore: string; confirmedCount: number };

/** What one write takes on the slow server. */
let writeMs: number;
/** The favourites the server holds, with its own time for each, and the climbs sent there. */
let onServer: Map<string, number>;
let sentOnServer: Set<string>;
/** What only the server knows: the climb each duplicate stands for. */
const canonicalOf: Record<string, string | undefined> = { duplicate: 'the-climb' };
let queryClient: QueryClient;
let end: () => void;

const LIST_KEY = ['smartPlaylist', 'CLIMB_LATER', 'viewer'];
const START = Date.UTC(2026, 11, 1, 10);
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const refOf = (climbUuid: string) => ({ boardType: 'kilter', climbUuid });
const inStore = () =>
  climbLaterStore
    .getSaves()
    .map(({ climbUuid }) => climbUuid)
    .sort();
const inSqlite = async () =>
  (await db.getAllAsync<{ uuid: string }>('SELECT climb_uuid AS uuid FROM user_favorites ORDER BY climb_uuid')).map(
    ({ uuid }) => uuid,
  );
const waiting = () =>
  db.getAllAsync<{ table_name: string }>("SELECT table_name FROM pending_mutations WHERE status = 'pending'");
const page = (uuids: string[], total: number, hasMore: boolean) =>
  ({
    meta: { type: 'CLIMB_LATER', userId: 'viewer', userName: 'Climber', climbCount: total },
    climbs: uuids.map((uuid) => ({ uuid })),
    totalCount: total,
    hasMore,
  }) as unknown as SmartPlaylistResult;
const listed = () =>
  queryClient
    .getQueryData<InfiniteData<SmartPlaylistResult>>(LIST_KEY)
    ?.pages.flatMap((page) => page.climbs.map(({ uuid }) => uuid));

async function save(climbUuid: string) {
  await expect(toggleClimbLater({ ...refOf(climbUuid), angle: 40 }, 'list')?.saved).resolves.toBe(true);
}
const logSend = (climbUuid: string) =>
  enqueue(
    db,
    'boardsesh_ticks',
    'create',
    { climbUuid, boardType: 'kilter', angle: 40, status: 'send' },
    `tick-${climbUuid}`,
  );

/** Two climbs saved long ago, one of them sent, on this phone and on the server. */
async function startWithTwo() {
  await save('old');
  await save('old-sent');
  await db.runAsync("DELETE FROM pending_mutations WHERE status = 'pending'");
  onServer.set('old', START - 2_000).set('old-sent', START - 1_000);
  sentOnServer.add('old-sent');
  climbLaterStore.noteTick(refOf('old-sent'), { status: 'send' });
}

async function planToClear(): Promise<ClimbLaterClearPlan> {
  const plan = await planClimbLaterClear();
  if (!plan || plan === 'syncing') {
    throw new Error(`no plan: ${plan}`);
  }
  return plan;
}
/** Both halves, as the hook runs them, with nothing between. */
const clear = async (scope: Scope) => clearClimbLater(await planToClear(), scope);
/** The confirm is open. */
async function openConfirm(): Promise<ClimbLaterClearPlan> {
  const planned = planToClear();
  await pass(100);
  return planned;
}

beforeEach(async () => {
  vi.useFakeTimers({ now: START });
  writeMs = 300;
  onServer = new Map();
  sentOnServer = new Set();
  mocks.offline = true;
  mocks.report.mockReset();
  mocks.write.mockReset().mockImplementation(async (query: string, { input }: { input: WriteInput }) => {
    await wait(writeMs);
    const name = /mutation (\w+)/.exec(query)?.[1] ?? '';
    if (name === 'AddFavorite' && !onServer.has(input.climbUuid)) {
      onServer.set(input.climbUuid, Date.now());
    } else if (name === 'RemoveFavorite') {
      onServer.delete(input.climbUuid);
    } else if (name === 'SaveTick') {
      sentOnServer.add(input.climbUuid);
    }
    return {};
  });
  mocks.read.mockReset().mockImplementation(async (query: string, variables?: { input: ClearInput }) => {
    await wait(50);
    if (query === GET_CLIMB_LATER_CLEAR_PREVIEW) {
      const times = [...onServer.values()];
      return {
        climbLaterClearPreview: {
          climbCount: onServer.size,
          sentCount: [...onServer.keys()].filter((uuid) => sentOnServer.has(uuid)).length,
          savedBefore: times.length > 0 ? new Date(Math.max(...times)).toISOString() : null,
        },
      };
    }
    expect(query).toBe(CLEAR_CLIMB_LATER_LIST);
    const { scope, savedBefore, confirmedCount } = variables!.input;
    const gone = [...onServer].flatMap(([uuid, savedAt]) =>
      savedAt <= Date.parse(savedBefore) && (scope === 'ALL' || sentOnServer.has(uuid)) ? [uuid] : [],
    );
    if (gone.length > confirmedCount) {
      return { clearClimbLaterList: { removed: [], confirmAgain: true } };
    }
    gone.forEach((uuid) => onServer.delete(uuid));
    const removed = gone.map((uuid) => ({ ...refOf(canonicalOf[uuid] ?? uuid), savedUuids: [uuid] }));
    return { clearClimbLaterList: { removed, confirmAgain: false } };
  });
  __resetDrainerStateForTests();
  onlineManager.setOnline(true);
  db = createTestDatabase();
  await runMigrations(db);
  await stampLocalUserId(db, 'viewer');
  queryClient = new QueryClient();
  end = startClimbLaterSession({ userId: 'viewer', queryClient, offlineEnabled: () => mocks.offline });
  climbLaterStore.replaceAll([], climbLaterStore.getWriteStamp());
  // Saves here wait in the outbox until a test sends them.
  onlineManager.setOnline(false);
  await startWithTwo();
  onlineManager.setOnline(true);
});
afterEach(async () => {
  end();
  await pass(60_000);
  vi.useRealTimers();
  db.close();
  __resetDrainerStateForTests();
});

describe('what goes', () => {
  it('Remove sent climbs takes off the sent ones alone, on the server and here', async () => {
    const cleared = clear('SENT');
    await pass(1_000);
    await expect(cleared).resolves.toBe(1);
    expect([...onServer.keys()]).toEqual(['old']);
    expect(await inSqlite()).toEqual(['old']);
    expect(inStore()).toEqual(['old']);
    // The server took it off already: nothing goes back to it as a write of this phone.
    expect(await waiting()).toEqual([]);
  });

  it('Clear list takes off everything', async () => {
    const cleared = clear('ALL');
    await pass(1_000);
    await expect(cleared).resolves.toBe(2);
    expect([onServer.size, await inSqlite(), inStore()]).toEqual([0, [], []]);
  });

  it('takes off a duplicate saved here, which this phone does not know to be one', async () => {
    await save('duplicate');
    await pass(1_000);
    // The server's page shows it under the climb it stands for.
    queryClient.setQueryData(LIST_KEY, { pages: [page(['the-climb', 'old'], 2, false)], pageParams: [0] });
    const cleared = clear('ALL');
    await pass(1_000);
    await expect(cleared).resolves.toBe(3);
    expect([await inSqlite(), inStore(), listed()]).toEqual([[], [], []]);
  });

  it('leaves a climb saved on another phone while the confirm was open', async () => {
    const plan = await openConfirm();
    expect(plan).toMatchObject({ climbCount: 2, sentCount: 1 });
    onServer.set('since', Date.now());
    const cleared = clearClimbLater(plan, 'ALL');
    await pass(100);
    await expect(cleared).resolves.toBe(2);
    expect([...onServer.keys()]).toEqual(['since']);
  });

  it('leaves a climb saved on this phone while the confirm was open, sent or still waiting', async () => {
    const plan = await openConfirm();
    await save('delivered');
    await pass(1_000);
    expect([...onServer.keys()]).toContain('delivered');
    onlineManager.setOnline(false);
    await save('waiting');
    onlineManager.setOnline(true);
    const cleared = clearClimbLater(plan, 'ALL');
    await pass(100);
    await expect(cleared).resolves.toBe(2);
    expect(await inSqlite()).toEqual(['delivered', 'waiting']);
    expect(inStore()).toEqual(['delivered', 'waiting']);
  });

  it('takes nothing off when more would go than the climber was told, and is ready to ask again', async () => {
    const plan = await openConfirm();
    sentOnServer.add('old');
    const cleared = clearClimbLater(plan, 'SENT');
    await pass(100);
    await expect(cleared).resolves.toBe('changed');
    expect([onServer.size, await inSqlite(), inStore()]).toEqual([2, ['old', 'old-sent'], ['old', 'old-sent']]);
    const secondClear = clear('SENT');
    await pass(1_000);
    await expect(secondClear).resolves.toBe(2);
  });

  it('counts none and asks for nothing on an empty list', async () => {
    onServer.clear();
    const cleared = clear('ALL');
    await pass(100);
    await expect(cleared).resolves.toBe(0);
    expect(mocks.read).toHaveBeenCalledOnce();
  });
});

describe('writes that wait on this phone', () => {
  it('go out first, sends too, so the server counts them', async () => {
    onlineManager.setOnline(false);
    await save('new');
    await logSend('old');
    onlineManager.setOnline(true);
    const planned = planClimbLaterClear();
    await pass(2_000);
    await expect(planned).resolves.toMatchObject({ climbCount: 3, sentCount: 2 });
    expect(await waiting()).toEqual([]);
  });

  it('hold the count back when they take too long, and then nothing is asked or taken off', async () => {
    writeMs = CLEAR_WAIT_LIMIT_MS * 2;
    onlineManager.setOnline(false);
    await save('new');
    onlineManager.setOnline(true);
    const planned = planClimbLaterClear();
    await pass(CLEAR_WAIT_LIMIT_MS + 200);
    await expect(planned).resolves.toBe('syncing');
    expect(mocks.read).not.toHaveBeenCalled();
    expect(inStore()).toEqual(['new', 'old', 'old-sent']);
  });

  it('hold it back no longer than that when there is no outbox either', async () => {
    mocks.offline = false;
    mocks.read.mockImplementationOnce(() => wait(CLEAR_WAIT_LIMIT_MS * 4));
    void toggleClimbLater({ ...refOf('new'), angle: 40 }, 'video');
    const planned = planClimbLaterClear();
    await pass(CLEAR_WAIT_LIMIT_MS + 100);
    await expect(Promise.race([planned, Promise.resolve('still waiting')])).resolves.toBe('syncing');
  });

  it('show as counting from the tap until the count is in, whatever comes of it', async () => {
    writeMs = CLEAR_WAIT_LIMIT_MS * 2;
    onlineManager.setOnline(false);
    await save('new');
    onlineManager.setOnline(true);
    const planned = planClimbLaterClear();
    expect(isClimbLaterCounting()).toBe(true);
    await pass(CLEAR_WAIT_LIMIT_MS - 200);
    expect(isClimbLaterCounting()).toBe(true);
    await pass(400);
    await expect(planned).resolves.toBe('syncing');
    expect(isClimbLaterCounting()).toBe(false);
  });

  it('are not waited for when one can never be sent', async () => {
    onlineManager.setOnline(false);
    await save('refused');
    await db.runAsync("UPDATE pending_mutations SET status = 'dead_letter'");
    onlineManager.setOnline(true);
    const cleared = clear('ALL');
    await pass(200);
    await expect(cleared).resolves.toBe(2);
    // The server never had it, so it cannot have taken it off.
    expect(await inSqlite()).toEqual(['refused']);
  });

  it('nor when one waits for a climb that was refused, and the plan says that it stays', async () => {
    await enqueue(db, 'board_climbs', 'create', { uuid: 'mine' }, 'my-climb', { entityKey: 'climb:spray:mine' });
    await db.runAsync("UPDATE pending_mutations SET status = 'dead_letter'");
    onlineManager.setOnline(false);
    await toggleClimbLater({ boardType: 'spray', climbUuid: 'mine', angle: 40 }, 'list')?.saved;
    onlineManager.setOnline(true);
    await expect(openConfirm()).resolves.toMatchObject({ climbCount: 2, leftBehind: { ALL: 1, SENT: 0 } });
    climbLaterStore.noteTick({ boardType: 'spray', climbUuid: 'mine' }, { status: 'send' });
    const plan = await openConfirm();
    expect(plan.leftBehind).toEqual({ ALL: 1, SENT: 1 });
    const cleared = clearClimbLater(plan, 'ALL');
    await pass(200);
    await expect(cleared).resolves.toBe(2);
    expect(await inSqlite()).toEqual(['mine']);
    // By itself it does come off.
    await takeOffClimbLater({ boardType: 'spray', climbUuid: 'mine' }, 'list')?.tap.saved;
    expect(await inSqlite()).toEqual([]);
  });

  it('lets a tap without an outbox reach the server before it counts', async () => {
    mocks.offline = false;
    let isAnswered = false;
    mocks.read.mockImplementationOnce(async () => {
      await wait(500);
      onServer.set('new', Date.now());
      isAnswered = true;
      return {};
    });
    const tap = toggleClimbLater({ ...refOf('new'), angle: 40 }, 'video');
    const planned = planClimbLaterClear();
    await pass(1_000);
    expect(isAnswered).toBe(true);
    await expect(tap?.saved).resolves.toBe(true);
    await expect(planned).resolves.toMatchObject({ climbCount: 3 });
  });
});

describe('when it goes wrong', () => {
  it('changes nothing here when the server refused, or has no such clear yet', async () => {
    const plan = await openConfirm();
    mocks.read.mockRejectedValue(new Error('Cannot query field "clearClimbLaterList" on type "Mutation"'));
    await expect(clearClimbLater(plan, 'ALL')).rejects.toThrow('Cannot query field');
    expect([await inSqlite(), inStore()]).toEqual([
      ['old', 'old-sent'],
      ['old', 'old-sent'],
    ]);
  });

  it('says it is cleared when only this phone could not write it down, and reports that', async () => {
    const plan = await openConfirm();
    const transaction = vi.spyOn(db, 'withExclusiveTransactionAsync').mockRejectedValue(new Error('disk I/O error'));
    const cleared = clearClimbLater(plan, 'ALL');
    await pass(10_000);
    await expect(cleared).resolves.toBe(2);
    expect(mocks.report).toHaveBeenCalled();
    expect(inStore()).toEqual([]);
    transaction.mockRestore();
  });

  /** The next climber saved the same climb. */
  function switchAccount() {
    end();
    end = startClimbLaterSession({ userId: 'next', queryClient, offlineEnabled: () => true });
    climbLaterStore.replaceAll(
      [{ ...refOf('old'), angle: 40, isMirror: false, savedAt: '2026-12-01T10:00:00.000Z' }],
      climbLaterStore.getWriteStamp(),
    );
  }

  it("makes no plan for the next account's list", async () => {
    const planned = planClimbLaterClear();
    switchAccount();
    await pass(100);
    await expect(planned).resolves.toBeNull();
  });

  it('leaves the next account alone when the climber switched while it cleared', async () => {
    const plan = await openConfirm();
    const cleared = clearClimbLater(plan, 'ALL');
    switchAccount();
    await pass(100);
    await expect(cleared).resolves.toBeNull();
    expect(inStore()).toEqual(['old']);
    expect(await inSqlite()).toEqual(['old', 'old-sent']);
    // A confirm that was still open is no good there either.
    mocks.read.mockClear();
    await expect(clearClimbLater(plan, 'ALL')).resolves.toBeNull();
    expect(mocks.read).not.toHaveBeenCalled();
  });
});

describe('Undo', () => {
  it('of a single removal still works after a clear, and that climb stays', async () => {
    const taken = takeOffClimbLater(refOf('old'), 'list');
    await taken?.tap.saved;
    const cleared = clear('ALL');
    await pass(2_000);
    await expect(cleared).resolves.toBe(1);
    await expect(putOnClimbLater(taken!.removed, 'list')?.saved).resolves.toBe(true);
    await pass(2_000);
    expect([...onServer.keys()]).toEqual(['old']);
    expect(inStore()).toEqual(['old']);
  });
});

describe('the pages on screen', () => {
  /** The list is open, and reading it again takes two seconds. */
  function openList(): () => void {
    queryClient.setQueryData(LIST_KEY, { pages: [page(['old', 'old-sent'], 3, true)], pageParams: [0] });
    const observer = new InfiniteQueryObserver<SmartPlaylistResult>(queryClient, {
      queryKey: LIST_KEY,
      queryFn: async () => {
        await wait(2_000);
        return page(['deeper'], 1, false);
      },
      initialPageParam: 0,
      getNextPageParam: () => undefined,
      staleTime: Infinity,
    });
    return observer.subscribe(() => undefined);
  }

  it('lose the climbs at once, and it counts as clearing until they are read again', async () => {
    const close = openList();
    let isDone = false;
    const cleared = clear('ALL').finally(() => (isDone = true));
    await pass(200);
    expect(listed()).toEqual([]);
    expect(isDone).toBe(false);
    await pass(2_000);
    await expect(cleared).resolves.toBe(2);
    expect(listed()).toEqual(['deeper']);
    close();
  });

  it('keep the climbs when nothing went, and the next question does not wait for them', async () => {
    const close = openList();
    const plan = await openConfirm();
    sentOnServer.add('old');
    let isDone = false;
    const cleared = clearClimbLater(plan, 'SENT').finally(() => (isDone = true));
    await pass(200);
    expect(isDone).toBe(true);
    await expect(cleared).resolves.toBe('changed');
    expect(listed()).toEqual(['old', 'old-sent']);
    close();
  });
});

it('starts the outbox itself, and does not mind one that is running', async () => {
  onlineManager.setOnline(false);
  await save('new');
  onlineManager.setOnline(true);
  scheduleDrain(db, queryClient, offlineWriteFetch);
  await pass(100);
  const planned = planClimbLaterClear();
  await pass(1_000);
  await expect(planned).resolves.toMatchObject({ climbCount: 3 });
  expect(mocks.write).toHaveBeenCalledOnce();
});
