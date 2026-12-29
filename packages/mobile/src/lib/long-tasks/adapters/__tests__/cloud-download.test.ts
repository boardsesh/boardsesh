import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeOpenings } from '../../../attempts/__tests__/fake-opening';
import { CloudDownloads } from '../../../attempts/cloud-downloads';
import type { Archive } from '../../../attempts/use-archive';
import { fakePhone, launch, NOW } from '../../__tests__/task-fixture';

const wifi = { type: 'wifi', details: null, isConnected: true };
const mobile = { type: 'cellular', details: null, isConnected: true };
const none = { type: 'none', details: null, isConnected: false };
const phone = vi.hoisted(() => ({
  network: {} as object,
  app: 'active',
  hears: new Set<(network: object) => void>(),
  goes: new Set<(state: string) => void>(),
}));
vi.mock('react-native', () => ({
  AppState: {
    get currentState() {
      return phone.app;
    },
    addEventListener: (_: string, listener: (state: string) => void) => {
      phone.goes.add(listener);
      return { remove: () => phone.goes.delete(listener) };
    },
  },
}));
vi.mock('@react-native-community/netinfo', () => ({
  default: {
    refresh: async () => phone.network,
    addEventListener: (listener: (network: object) => void) => {
      phone.hears.add(listener);
      listener(phone.network);
      return () => phone.hears.delete(listener);
    },
  },
}));

import { connectCloudDownloads, type CloudDownloadIO } from '../cloud-download';
import { publishRun } from '../run-owned-work';
import { runOf, videos } from './import-run-fixture';

const settle = () => vi.advanceTimersByTimeAsync(0);
const network = async (next: object) => {
  phone.network = next;
  phone.hears.forEach((hear) => hear(next));
  await settle();
};
const appGoes = async (state: string) => {
  phone.app = state;
  phone.goes.forEach((goes) => goes(state));
  await settle();
};
const words = (key: string, count?: number) => ({
  namespace: 'video',
  key: `cloud.${key}`,
  ...(count !== undefined && { params: { count } }),
});

let openings: ReturnType<typeof fakeOpenings>;
let downloads: CloudDownloads;
let leave = () => {};
const latest = (id: string) => openings.asked.filter((one) => one.id === id).at(-1)!;
const lands = async (id: string) => {
  latest(id).opens(`file:///${id}.mov`);
  await settle();
};
const breaks = async (id: string, code: Parameters<ReturnType<typeof latest>['fails']>[0]) => {
  latest(id).fails(code);
  await settle();
};

function connect(tasks = launch(fakePhone(), 'alex')) {
  let library: ReturnType<CloudDownloadIO['library']> = { owner: 'alex', downloads };
  const listeners = new Set<() => void>();
  leave = connectCloudDownloads({
    tasks,
    library: () => library,
    onLibraryChange: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    isAway: () => phone.app === 'background',
    now: Date.now,
  });
  const only = () => {
    expect(tasks.ids()).toHaveLength(1);
    return tasks.get(tasks.ids()[0])!;
  };
  const signOut = () => {
    library = null;
    listeners.forEach((listener) => listener());
  };
  return { tasks, only, signOut, actions: () => tasks.actions(only().id), names: () => tasks.actionNames(only().id) };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  phone.network = wifi;
  phone.app = 'active';
  openings = fakeOpenings();
  downloads = new CloudDownloads({ current: () => true, openVideo: openings.openVideo } as unknown as Archive);
});
afterEach(() => {
  leave();
  publishRun(null);
  downloads.close();
  vi.useRealTimers();
});

describe('getting videos from iCloud as a task', () => {
  it('is one row for the whole queue, until it is cleared', async () => {
    const { tasks, only, names, actions } = connect();
    expect(tasks.ids()).toEqual([]);
    downloads.add(['a', 'b', 'c']);
    expect(only()).toMatchObject({
      id: `cloud-download:${NOW}-1`,
      kind: 'cloud-download',
      owner: 'alex',
      title: words('started', 3),
      state: { is: 'running' },
      progress: { type: 'units', done: 0, total: 3, unit: 'videos' },
      tier: { is: 'needs-app-open' },
      origin: 'user',
      canStop: true,
      confirmStop: false,
      home: { path: '/my-attempts' },
      notifyOnDone: 'never',
    });
    expect(names()).toBe('stop');
    latest('a').progress(0.5);
    expect(only().progress).toMatchObject({ done: 0.5 });
    await lands('a');
    await lands('b');
    await lands('c');
    expect(only()).toMatchObject({
      state: { is: 'done', result: words('finished', 3) },
      progress: { done: 3, total: 3 },
      canStop: false,
    });
    expect(names()).toBe('clear');
    actions().clear?.();
    // The queue still has what came in, and that is no news.
    downloads.queue.cancel('a');
    expect(tasks.ids()).toEqual([]);
  });

  it('has no number while more is being looked for', async () => {
    const { tasks, only } = connect();
    downloads.gather('library', ['a', 'b'], false);
    expect(only()).toMatchObject({ title: words('gettingSome'), progress: { type: 'unknown' } });
    await settle();
    await breaks('a', 'cloud');
    expect(only()).toMatchObject({ title: words('gettingSome'), progress: { type: 'unknown' } });
    await lands('b');
    expect(only()).toMatchObject({ title: words('started', 1), state: { is: 'running' } });
    await lands('a');
    expect(only().state).toEqual({ is: 'done', result: words('finished', 1) });
    expect(tasks.ids()).toHaveLength(1);
  });

  it('leaves no row when they were all on the phone already', async () => {
    const { tasks } = connect();
    downloads.gather('library', ['a'], false);
    await settle();
    await lands('a');
    expect(tasks.ids()).toEqual([]);
  });

  it('waits for Wi-Fi, and for signal, and goes on by itself', async () => {
    const { only } = connect();
    phone.network = mobile;
    downloads.add(['a', 'b']);
    expect(only().state).toEqual({ is: 'waiting', reason: 'wifi' });
    await network(none);
    expect(only().state).toEqual({ is: 'waiting', reason: 'signal' });
    await network(wifi);
    expect(only().state).toEqual({ is: 'running' });
  });

  it('is in line until the phone says what it is connected to', async () => {
    const { only } = connect();
    phone.network = { type: 'unknown', details: null, isConnected: null };
    downloads.add(['a']);
    expect(only()).toMatchObject({ state: { is: 'queued' }, progress: { type: 'unknown' } });
    expect(only().startedAt).toBeUndefined();
  });

  it('is paused with the app away once nothing moves, and goes on when they are back', async () => {
    const { only } = connect();
    downloads.add(['a']);
    await appGoes('background');
    expect(only().state).toEqual({ is: 'running' });
    await breaks('a', 'cancelled');
    expect(only().state).toEqual({ is: 'paused', by: 'system' });
    await appGoes('active');
    expect(only().state).toEqual({ is: 'running' });
  });

  it('is not away behind Control Centre or a question of the system, as the queue has it', async () => {
    const { only } = connect();
    downloads.add(['a', 'b', 'c']);
    await appGoes('inactive');
    await lands('a');
    // The next one still starts, and what breaks off has failed: nothing brings it back by itself.
    expect(downloads.queue.current().items.get('c')?.state).toBe('fetching');
    expect(only().state).toEqual({ is: 'running' });
    await lands('b');
    await breaks('c', 'cancelled');
    expect(only().state.is).toBe('failed');
  });

  it('says what did not come, and Try again is the same task without a yes to mobile data', async () => {
    const { only, names, actions } = connect();
    downloads.add(['a', 'b', 'c']);
    await breaks('a', 'unreadable');
    expect(only()).toMatchObject({ state: { is: 'running' }, subtitle: words('failed', 1) });
    await lands('b');
    await lands('c');
    const { id } = only();
    expect(only()).toMatchObject({
      state: { is: 'failed', reason: words('failed', 1), isRetryable: true },
      progress: { done: 2, total: 3 },
    });
    expect(only().subtitle).toBeUndefined();
    expect(names()).toBe('retry,clear');
    await network(mobile);
    actions().retry?.();
    expect(only()).toMatchObject({ id, title: words('started', 1), state: { is: 'waiting', reason: 'wifi' } });
    await network(wifi);
    await lands('a');
    expect(only()).toMatchObject({ id, state: { is: 'done' } });
  });

  it('says that the phone is full', async () => {
    const { only } = connect();
    downloads.add(['a', 'b', 'c']);
    await breaks('a', 'full');
    await lands('b');
    expect(only().state).toMatchObject({ is: 'failed', reason: words('full') });
  });

  it('stops everything, also what is still being looked for', async () => {
    const { only, names, actions } = connect();
    downloads.add(['z']);
    downloads.gather('library', ['a', 'b'], false);
    actions().stop?.();
    await settle();
    expect(downloads.isGathering('library')).toBe(false);
    expect([...downloads.queue.current().items]).toEqual([]);
    expect(only()).toMatchObject({ state: { is: 'stopped' }, canStop: false });
    expect(names()).toBe('clear');
    downloads.add(['c']);
    expect(only()).toMatchObject({ id: `cloud-download:${NOW}-2`, state: { is: 'running' } });
  });

  it('stops its own search next to an import, and nothing of what the import gets', async () => {
    const { tasks, actions } = connect();
    publishRun(runOf({ phase: 'fetching-cloud', videos: videos(3, 'landed') }));
    const ofRun = ['clip-0', 'clip-1', 'clip-2'];
    downloads.gather('import/one/1', ofRun, false);
    await settle();
    await breaks('clip-0', 'cloud');
    expect(tasks.ids()).toEqual([]);
    // A list with one of the videos of the import, one that is known to be in iCloud, and one that nobody asked about.
    downloads.add(['a']);
    downloads.gather('library', ['clip-0', 'a', 'b'], false);
    actions().stop?.();
    expect(downloads.isGathering('library')).toBe(false);
    expect(downloads.isGathering('import/one/1')).toBe(true);
    expect(tasks.get(tasks.ids()[0])?.state).toEqual({ is: 'stopped' });
    // The import goes on looking, and nothing brings the others back.
    await breaks('clip-1', 'cloud');
    await breaks('clip-2', 'cloud');
    await vi.advanceTimersByTimeAsync(10_000);
    expect([...downloads.queue.current().items.keys()]).toEqual(ofRun);
    expect(openings.asked.map(({ id }) => id)).not.toContain('b');
    expect(tasks.get(tasks.ids()[0])?.state).toEqual({ is: 'stopped' });
  });

  it('keeps the time of the last step, however often it looks', async () => {
    const { tasks, only } = connect();
    downloads.add(['a', 'b', 'c', 'd']);
    const { id } = only();
    vi.setSystemTime(NOW + 1000);
    latest('a').progress(0.3);
    expect(tasks.tickedAt(id)).toBe(NOW + 1000);
    vi.setSystemTime(NOW + 9000);
    latest('a').progress(0.3);
    downloads.queue.putFirst(['d']);
    expect(tasks.tickedAt(id)).toBe(NOW + 1000);
  });

  it('waits for the account, saves nothing, and goes with it', async () => {
    const disk = fakePhone();
    const { tasks, only, signOut } = connect(launch(disk));
    downloads.add(['a']);
    expect(tasks.ids()).toEqual([]);
    tasks.setOwner('alex');
    expect(only().state.is).toBe('running');
    await breaks('a', 'gone');
    expect(only().state.is).toBe('failed');
    expect(disk.writes).toEqual([]);
    signOut();
    expect(tasks.ids()).toEqual([]);
    tasks.setOwner('sam');
    tasks.setOwner('alex');
    expect(tasks.ids()).toEqual([]);
  });

  it('writes nothing with the flag off, and stops listening', async () => {
    const disk = fakePhone();
    const { tasks, only } = connect(launch(disk, 'alex', () => false));
    downloads.add(['a']);
    leave();
    const { id } = only();
    await breaks('a', 'gone');
    expect(tasks.get(id)?.state.is).toBe('running');
    expect(disk.writes).toEqual([]);
  });
});
