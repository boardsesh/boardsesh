import type { ScopeDownloadProgress } from '@boardsesh/offline-sync';
import { haltedState, type TaskState } from '@boardsesh/long-tasks';
import type { TFunction } from 'i18next';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@boardsesh/offline-sync', () => ({}));
vi.mock('../../../../db', () => ({ getDatabaseHandle: () => null }));
vi.mock('../../../../offline/turn-off-offline-board', () => ({ turnOffOfflineBoard: vi.fn() }));
vi.mock('../../../../offline/automatic-download-network', () => ({}));
vi.mock('../../../../offline/background-hold', () => ({}));
vi.mock('../../../../offline/download-keep-awake-store', () => ({}));
vi.mock('../../../../offline/download-lifecycle', () => ({}));
vi.mock('../../../../settings', () => ({}));
vi.mock('../../../background-work/shared-work', () => ({}));
vi.mock('../../../connectivity/connectivity-store', () => ({}));

import type { DownloadRequest } from '../../../../offline/download-lifecycle';
import type { DownloadActivity } from '../../../../sync/download-activity-store';
import boards from '../../../../../../shared/i18n/locales/en-US/boards.json';
import common from '../../../../../../shared/i18n/locales/en-US/common.json';
import { failed, fakePhone, launch, NOW, stopped } from '../../__tests__/task-fixture';
import { connectBoardDownloads, type BoardDownloadIO } from '../board-download';
import { boardDownloadWords } from '../board-download-words';

const KILTER = 'kilter:1:10';
const TENSION = 'tension:9:1';
const ID = `board-download:${KILTER}`;
const words = (key: string) => ({ namespace: 'boards', key: `mobile.offline.${key}` });

/** The sync by hand: what it has, and one call to say that something changed. */
function fakeSync(phone = fakePhone()) {
  const tasks = launch(phone, 'alex');
  const requests = new Map<string, DownloadRequest>();
  const activities = new Map<string, DownloadActivity>();
  const listeners = new Set<(request: DownloadRequest | null) => void>();
  const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
  let nextRequest = 0;
  const sync = {
    owner: 'alex' as string | null,
    taps: new Set<string>(),
    enabled: new Set<string>(),
    removing: new Set<string>(),
    names: new Map([[KILTER, 'Garage']]),
    needsWifi: false,
    isOffline: false,
    isKept: false,
    halt: null as TaskState | null,
    needsApp: new Set<string>(),
    now: NOW,
  };
  const io = {
    tasks,
    owner: () => sync.owner,
    requests: () => [...requests.values()],
    subscribeRequests: (listener) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    activity: (scopeKey) => activities.get(scopeKey) ?? null,
    activeScope: () => [...activities].find(([, { status }]) => status === 'active')?.[0] ?? null,
    startedByUser: () => [...sync.taps],
    isEnabled: (scopeKey) => sync.enabled.has(scopeKey),
    isBeingRemoved: ({ scopeKey }) => sync.removing.has(scopeKey),
    nameOf: (scopeKey) => sync.names.get(scopeKey) ?? null,
    waitsForWifi: (scopeKey) => sync.needsWifi && !sync.taps.has(scopeKey),
    isOffline: () => sync.isOffline,
    isKeptRunning: () => sync.isKept,
    halt: (scopeKey) => (sync.needsApp.has(scopeKey) ? { is: 'waiting', reason: 'app-open' } : sync.halt),
    subscribe: [],
    stop: vi.fn(),
    retry: vi.fn(),
    now: () => sync.now,
  } satisfies BoardDownloadIO;
  const say = async (request: DownloadRequest | null = null) => {
    listeners.forEach((listener) => listener(request));
    await settle();
  };
  return {
    sync,
    io,
    tasks,
    say,
    connect: async () => {
      const leave = connectBoardDownloads(io);
      await settle();
      return leave;
    },
    async turnOn(scopeKey = KILTER, by: 'tap' | 'app' = 'tap') {
      nextRequest += 1;
      const request: DownloadRequest = {
        scopeKey,
        requestId: `request-${nextRequest}`,
        requestedAt: NOW,
        trigger: by === 'tap' ? 'toggle' : 'auto-download-all',
        origin: 'requested',
        state: 'requested',
      };
      requests.set(scopeKey, request);
      sync.enabled.add(scopeKey);
      if (by === 'tap') {
        sync.taps.add(scopeKey);
      }
      await say(request);
    },
    async moves(change: Partial<ScopeDownloadProgress> = {}, status: DownloadActivity['status'] = 'active') {
      const progress: ScopeDownloadProgress = {
        scopeKey: KILTER,
        phase: 'downloading',
        fraction: null,
        wireBytes: null,
        wireBytesDone: null,
        queuedScopes: 0,
        ...change,
      };
      activities.set(progress.scopeKey, { status, progress });
      const request = requests.get(progress.scopeKey);
      if (request) {
        requests.set(progress.scopeKey, { ...request, state: 'started' });
      }
      await say();
    },
    /** As the sync does it: the tap is forgotten before the request ends. */
    async ends(state: 'completed' | 'abandoned', reason?: string, scopeKey = KILTER) {
      const request = requests.get(scopeKey);
      requests.delete(scopeKey);
      activities.delete(scopeKey);
      sync.taps.delete(scopeKey);
      if (state === 'abandoned') {
        sync.enabled.delete(scopeKey);
      }
      await say(request && { ...request, state, reason });
    },
    row: (scopeKey = KILTER) => tasks.get(`board-download:${scopeKey}`),
    actions: () => tasks.actionNames(ID),
  };
}
type Sync = ReturnType<typeof fakeSync>;
let app: Sync;
beforeEach(async () => {
  app = fakeSync();
  await app.connect();
});

describe('what a row says', () => {
  const cases: [string, (app: Sync) => Promise<void> | void, object, string][] = [
    ['just turned on', () => {}, { state: { is: 'queued' }, subtitle: words('pill.waiting') }, 'stop'],
    [
      'downloading, with a number',
      ({ moves }) => moves({ fraction: 0.42 }),
      { state: { is: 'running' }, subtitle: words('bootstrapping'), progress: { type: 'fraction', fraction: 0.42 } },
      'stop',
    ],
    [
      'unpacking',
      ({ moves }) => moves({ phase: 'unpacking', fraction: 0.8 }),
      { state: { is: 'running' }, subtitle: words('bootstrapImporting') },
      'stop',
    ],
    [
      'page by page, where the engine has no number',
      ({ moves }) => moves({ phase: 'finishing', rowsProcessed: 400 }),
      { state: { is: 'running' }, subtitle: words('finalizing'), progress: { type: 'unknown' } },
      'stop',
    ],
    [
      'behind another board',
      async ({ turnOn, moves }) => {
        await turnOn(TENSION);
        await moves({ scopeKey: TENSION });
      },
      { state: { is: 'queued' } },
      'stop',
    ],
    [
      'without signal',
      async ({ sync, moves }) => {
        sync.isOffline = true;
        await moves({ fraction: 0.42 });
      },
      { state: { is: 'waiting', reason: 'signal' } },
      'stop',
    ],
    [
      'unpacking without signal, which needs none',
      async ({ sync, moves }) => {
        sync.isOffline = true;
        await moves({ phase: 'unpacking' });
      },
      { state: { is: 'running' } },
      'stop',
    ],
    [
      'with the app away and nothing that keeps it going',
      async ({ sync, moves }) => {
        sync.halt = haltedState('system');
        await moves();
      },
      { state: { is: 'paused', by: 'system' }, tier: { is: 'needs-app-open' } },
      'stop',
    ],
    [
      'at a step that needs the app, with the card there for another board',
      async ({ sync, moves }) => {
        sync.isKept = true;
        sync.needsApp.add(KILTER);
        await moves({ phase: 'unpacking' });
      },
      { state: { is: 'waiting', reason: 'app-open' }, tier: { is: 'needs-app-open' } },
      'stop',
    ],
    [
      'after a sync that broke off',
      ({ moves }) => moves({}, 'failed'),
      { state: { is: 'failed', reason: words('pill.failed'), isRetryable: true }, canStop: false },
      'retry,clear',
    ],
    [
      'on the phone',
      async ({ moves, ends }) => {
        await moves();
        await ends('completed');
      },
      { state: { is: 'done', result: words('available') }, progress: { type: 'fraction', fraction: 1 } },
      'clear',
    ],
    [
      'turned off half way',
      async ({ moves, ends }) => {
        await moves({ fraction: 0.42 });
        await ends('abandoned', 'disabled');
      },
      { state: { is: 'stopped' }, tier: { is: 'needs-app-open' } },
      'clear',
    ],
  ];
  it.each(cases)('%s', async (_name, happens, record, actions) => {
    await app.turnOn();
    await happens(app);
    expect(app.row()).toMatchObject({
      owner: 'alex',
      origin: 'user',
      title: { namespace: 'common', key: 'longTasks.boardDownload', params: { board: 'Garage' } },
      home: { path: '/boards/manage' },
      confirmStop: false,
      notifyOnDone: 'never',
      ...record,
    });
    expect(app.actions()).toBe(actions);
  });

  it('goes on with the app closed only while the card is there or asked for', async () => {
    await app.turnOn();
    await app.moves();
    expect(app.row()?.tier).toEqual({ is: 'needs-app-open' });
    app.sync.isKept = true;
    await app.say();
    expect(app.row()?.tier).toEqual({ is: 'keeps-going', via: 'system-card' });
  });

  it('hands the presses to the engine', async () => {
    await app.turnOn();
    app.tasks.actions(ID).stop?.();
    expect(app.io.stop).toHaveBeenCalledWith(KILTER);
    await app.moves({}, 'failed');
    app.tasks.actions(ID).retry?.();
    expect(app.io.retry).toHaveBeenCalledWith(KILTER);
  });

  it('keeps a failed row away once cleared, until the engine goes on', async () => {
    await app.turnOn();
    await app.moves({}, 'failed');
    app.tasks.actions(ID).clear?.();
    await app.say();
    expect(app.row()).toBeUndefined();
    await app.moves();
    expect(app.row()?.state.is).toBe('running');
  });

  it('keeps its name after the board is forgotten, and does without one', async () => {
    await app.turnOn();
    app.sync.names.clear();
    await app.moves();
    expect(app.row()?.title.params).toEqual({ board: 'Garage' });
    await app.turnOn(TENSION);
    expect(app.row(TENSION)?.title).toEqual({ namespace: 'common', key: 'longTasks.boardDownloadUnnamed' });
  });

  it('ticks only when something came further', async () => {
    await app.turnOn();
    await app.moves({ rowsProcessed: 100 });
    app.sync.now += 5_000;
    await app.say();
    expect(app.tasks.tickedAt(ID)).toBe(NOW);
    await app.moves({ rowsProcessed: 200 });
    expect(app.tasks.tickedAt(ID)).toBe(NOW + 5_000);
  });
});

describe('what nobody asked for', () => {
  it('has a row of its own kind that waits for Wi-Fi', async () => {
    app.sync.needsWifi = true;
    await app.turnOn(KILTER, 'app');
    expect(app.row()).toMatchObject({
      origin: 'automatic',
      state: { is: 'waiting', reason: 'wifi' },
      subtitle: words('waitingForWifi'),
      notifyOnDone: 'never',
    });
  });

  it('never says that it goes on by the card, needs a look or counts as theirs', async () => {
    app.sync.isKept = true;
    await app.turnOn(KILTER, 'app');
    await app.moves();
    expect(app.row()).toMatchObject({ origin: 'automatic', tier: { is: 'needs-app-open' } });
    expect(app.tasks.summary()).toMatchObject({ runningCount: 0, waitingCount: 0, worst: null });
    await app.moves({}, 'failed');
    expect(app.row()?.state).toEqual({ is: 'waiting', reason: 'server' });
    expect(app.tasks.summary().needsLookCount).toBe(0);
    await app.ends('abandoned', 'disabled');
    expect(app.row()).toBeUndefined();
  });

  it('is theirs from their tap on, and stays theirs to the end', async () => {
    await app.turnOn(KILTER, 'app');
    app.sync.taps.add(KILTER);
    await app.moves();
    expect(app.row()?.origin).toBe('user');
    await app.ends('completed');
    expect(app.row()).toMatchObject({ origin: 'user', state: { is: 'done' } });
  });

  it('has no row for a refresh of a board that is on the phone', async () => {
    app.sync.enabled.add(KILTER);
    await app.moves({ rowsProcessed: 40 });
    expect(app.tasks.ids()).toEqual([]);
  });
});

describe('which rows there are', () => {
  it('takes one away that was on the phone already, or whose board is being removed', async () => {
    await app.turnOn();
    await app.ends('completed');
    expect(app.row()).toBeUndefined();
    await app.turnOn();
    app.sync.removing.add(KILTER);
    await app.say();
    expect(app.row()).toBeUndefined();
  });

  it('takes a done one away once its board is off, and a stopped one once it is on again', async () => {
    await app.turnOn();
    await app.moves();
    await app.ends('completed');
    app.sync.enabled.clear();
    await app.say();
    expect(app.row()).toBeUndefined();
    await app.turnOn();
    await app.moves();
    await app.ends('abandoned', 'disabled');
    app.sync.enabled.add(KILTER);
    await app.say();
    expect(app.row()).toBeUndefined();
  });

  it('waits for the account that owns the database, and drops ghosts only then', async () => {
    const phone = fakePhone();
    const before = launch(phone, 'alex');
    before.upsert(failed(ID, { kind: 'board-download' }));
    before.upsert(stopped(`board-download:${TENSION}`, { kind: 'board-download' }));
    const late = fakeSync(phone);
    late.sync.owner = null;
    await late.connect();
    expect(late.tasks.ids()).toHaveLength(2);
    late.sync.owner = 'alex';
    await late.say();
    expect(late.tasks.ids()).toEqual([`board-download:${TENSION}`]);
  });

  it('never shows the downloads of the account before', async () => {
    await app.turnOn();
    app.tasks.setOwner('sam');
    await app.say();
    expect(app.tasks.ids()).toEqual([]);
    app.sync.owner = 'sam';
    app.tasks.setOwner('sam');
    await app.say();
    expect(app.row()?.owner).toBe('sam');
  });

  it('hears nothing once it is let go', async () => {
    const other = fakeSync();
    const leave = await other.connect();
    leave();
    await other.turnOn();
    expect(other.tasks.ids()).toEqual([]);
  });
});

it('has a sentence for every word, and none for one it does not know', async () => {
  const catalogs: Record<string, unknown> = { boards, common };
  const t = ((path: string) => {
    const [namespace, key] = path.split(':');
    return key.split('.').reduce<unknown>((at, name) => (at ? Reflect.get(at, name) : undefined), catalogs[namespace]);
  }) as unknown as Parameters<typeof boardDownloadWords>[0] & TFunction;
  const said = new Set<string>();
  const hear = () => {
    const { title, subtitle, state } = app.row() ?? {};
    const all = [title, subtitle, state?.is === 'failed' ? state.reason : null, state?.is === 'done' && state.result];
    for (const entry of all) {
      if (entry) {
        expect(boardDownloadWords(t, entry), entry.key).toEqual(expect.any(String));
        said.add(entry.key);
      }
    }
  };
  await app.turnOn();
  hear();
  for (const phase of ['preparing', 'downloading', 'unpacking', 'grades', 'finishing'] as const) {
    await app.moves({ phase });
    hear();
  }
  await app.moves({}, 'failed');
  hear();
  await app.moves();
  await app.ends('completed');
  hear();
  expect(said.size).toBe(9);
  expect(boardDownloadWords(t, { namespace: 'common', key: 'gone.key' })).toBeNull();
});
