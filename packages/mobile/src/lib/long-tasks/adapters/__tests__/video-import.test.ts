import { taskSection } from '@boardsesh/long-tasks';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { retryImport, startImport, stopImport } from '../../../attempts/import-job';
import {
  importJob,
  onImportComplete,
  subscribeImport,
  type Intake,
  type IntakeProgress,
} from '../../../attempts/import-job-state';
import { fakePhone, launch, NOW } from '../../__tests__/task-fixture';

const phone = vi.hoisted(() => ({
  look: vi.fn(),
  app: { currentState: 'active', listeners: new Set<(state: string) => void>() },
}));
vi.mock('expo-file-system', () => ({ Paths: { cache: { uri: 'file:///cache' }, availableDiskSpace: 10_000_000_000 } }));
vi.mock('../../../share-video/look-at-video', () => ({ lookAtVideo: phone.look }));
vi.mock('react-native', () => ({
  Platform: { OS: 'ios' },
  AppState: {
    get currentState() {
      return phone.app.currentState;
    },
    addEventListener: (_: string, listener: (state: string) => void) => {
      phone.app.listeners.add(listener);
      return { remove: () => phone.app.listeners.delete(listener) };
    },
  },
}));
vi.mock('../open-imported', () => ({ openImported: vi.fn() }));

import { connectVideoImport, type VideoImportIO } from '../video-import';

type Load = { index: number; resolve: () => void; reject: (code: string) => void };

/** Videos picked in Photos, which a test lets in or fails. */
function picker(count: number, patch: Partial<Intake> = {}) {
  const loads: Load[] = [];
  let listener: (progress: IntakeProgress) => void = () => {};
  const intake: Intake = {
    items: Array.from({ length: count }, () => ({ bytes: 100 })),
    parallel: 2,
    load: (index) =>
      new Promise((resolve, reject) => {
        loads.push({
          index,
          resolve: () => resolve({ uri: `video-${index}` }),
          reject: (code) => reject(Object.assign(new Error('private/IMG_1.MOV'), { code })),
        });
      }),
    onProgress: (next) => {
      listener = next;
      return () => {
        listener = () => {};
      };
    },
    discard: () => {},
    release: () => {},
    ...patch,
  };
  const latest = (index: number) => loads.findLast((load) => load.index === index)!;
  return {
    intake,
    lands: async (index: number) => {
      latest(index).resolve();
      await settle();
    },
    fails: async (index: number, code: string) => {
      latest(index).reject(code);
      await settle();
    },
    moves: (index: number, fraction: number | null, bytes: number | null = null) =>
      listener({ index, fraction, bytes }),
  };
}

let clips = 0;
const library = {
  current: () => true,
  findRecording: vi.fn(async (): Promise<string | null> => null),
  importForReview: async () => ({ id: `clip-${clips++}` }) as never,
};
const settle = () => vi.advanceTimersByTimeAsync(0);
/** Until the adapter looks again at what only came further. */
const nextLook = () => vi.advanceTimersByTimeAsync(250);
let libraryOwner: string | null = 'alex';
const appGoes = (state: string) => {
  phone.app.currentState = state;
  phone.app.listeners.forEach((listener) => listener(state));
};
const open = vi.fn();

function connect(tasks = launch(fakePhone(), 'alex')) {
  const io: VideoImportIO = {
    tasks,
    job: importJob,
    subscribe: subscribeImport,
    onComplete: onImportComplete,
    owner: () => libraryOwner,
    isAway: () => phone.app.currentState !== 'active',
    isIos: true,
    actions: { stop: stopImport, retry: retryImport, open },
    now: Date.now,
  };
  leave = connectVideoImport(io);
  const only = () => {
    expect(tasks.ids()).toHaveLength(1);
    return tasks.get(tasks.ids()[0])!;
  };
  return { tasks, only, actions: () => tasks.actions(only().id), names: () => tasks.actionNames(only().id) };
}
let leave = () => {};
const words = (key: string, count?: number) => ({
  namespace: 'video',
  key: `bulk.arriving.${key}`,
  ...(count !== undefined && { params: { count } }),
});

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  clips = 0;
  libraryOwner = 'alex';
  phone.app.currentState = 'active';
  phone.look.mockResolvedValue({ video: { width: 720, height: 1280, seconds: 11 }, filmedMs: 1000 });
  library.findRecording.mockResolvedValue(null);
});
afterEach(() => {
  leave();
  stopImport();
  vi.useRealTimers();
});

describe('importing videos as a task', () => {
  it('is one row that counts, from the first video on its way to the last', async () => {
    const { tasks, only, names } = connect();
    const { intake, lands, moves } = picker(3);
    await startImport(library, async (_wanted, onPicked) => {
      onPicked(3);
      // Photos is open, or the app asks about links. Nothing is on its way.
      expect(tasks.ids()).toEqual([]);
      return intake;
    });
    const { id } = only();
    expect(id).toBe(`video-import:${NOW}-1`);
    expect(only()).toMatchObject({
      kind: 'video-import',
      owner: 'alex',
      title: words('title', 3),
      state: { is: 'running' },
      progress: { type: 'units', done: 0, total: 3, unit: 'videos' },
      tier: { is: 'needs-app-open' },
      origin: 'user',
      canStop: true,
      canPause: false,
      confirmStop: false,
      home: { path: '/my-attempts' },
      notifyOnDone: 'never',
    });
    expect(names()).toBe('stop,open');
    moves(0, 0.5);
    await nextLook();
    expect(only().progress).toMatchObject({ done: 0.5 });
    await lands(0);
    expect(only().progress).toMatchObject({ done: 1 });
    await lands(1);
    await lands(2);
    expect(only()).toMatchObject({
      id,
      state: { is: 'done', result: words('imported', 3) },
      progress: { done: 3, total: 3 },
      canStop: false,
    });
    expect(names()).toBe('clear,open');
    tasks.actions(id).clear?.();
    expect(tasks.ids()).toEqual([]);
  });

  it('has no number for one video until the phone says how far it is', async () => {
    const { only } = connect();
    const { intake, moves } = picker(1);
    await startImport(library, async () => intake);
    expect(only().progress).toEqual({ type: 'unknown' });
    moves(0, 0.4);
    await nextLook();
    expect(only().progress).toEqual({ type: 'fraction', fraction: 0.4 });
  });

  it('says that Photos keeps it waiting, and its time stands still', async () => {
    const { tasks, only } = connect();
    const { intake, moves } = picker(2);
    await startImport(library, async () => intake);
    const { id } = only();
    vi.setSystemTime(NOW + 1000);
    moves(0, 0.2);
    expect(tasks.tickedAt(id)).toBe(NOW + 1000);
    await vi.advanceTimersByTimeAsync(5000);
    expect(only().subtitle).toEqual(words('waiting'));
    expect(tasks.tickedAt(id)).toBe(NOW + 1000);
    // Too little to see, and still a step.
    moves(0, 0.202);
    expect(tasks.tickedAt(id)).toBe(NOW + 6000);
    expect(only().subtitle).toBeUndefined();
  });

  it('fails with the words of its own row, and Try again goes on with the same one', async () => {
    const { only, names, actions } = connect();
    const { intake, lands, fails } = picker(2);
    await startImport(library, async () => intake);
    await lands(0);
    await fails(1, 'offline');
    const { id } = only();
    expect(only()).toMatchObject({
      state: { is: 'failed', reason: words('offline', 1), isRetryable: true },
      progress: { done: 1, total: 2 },
      canStop: false,
    });
    expect(names()).toBe('retry,clear,open');
    actions().retry?.();
    expect(only()).toMatchObject({ id, state: { is: 'running' } });
    await lands(1);
    expect(only()).toMatchObject({ id, state: { is: 'done', result: words('imported', 2) } });
  });

  it('offers no Try again for a file that is damaged, and Clear ends the import', async () => {
    const { tasks, only, names, actions } = connect();
    phone.look.mockResolvedValue('empty');
    const { intake, lands } = picker(1);
    await startImport(library, async () => intake);
    await lands(0);
    expect(only().state).toEqual({ is: 'failed', reason: words('unreadable', 1), isRetryable: false });
    expect(names()).toBe('clear,open');
    actions().clear?.();
    expect(importJob()).toBeNull();
    expect(tasks.ids()).toEqual([]);
  });

  it('is stopped after Stop, here or in the review', async () => {
    const { only, names, actions } = connect();
    const { intake, lands } = picker(3);
    await startImport(library, async () => intake);
    await lands(0);
    actions().stop?.();
    expect(importJob()).toBeNull();
    expect(only()).toMatchObject({ state: { is: 'stopped' }, progress: { done: 1, total: 3 }, canStop: false });
    expect(names()).toBe('clear,open');
  });

  it('waits for the climber when a video broke off with the app away, and goes on by itself', async () => {
    const { only, names } = connect();
    const { intake, fails, lands } = picker(1);
    await startImport(library, async () => intake);
    const { id } = only();
    appGoes('background');
    await fails(0, 'unreadable');
    expect(only()).toMatchObject({ id, state: { is: 'waiting', reason: 'app-open' }, canStop: true });
    // Under Waiting and not under Needs a look: there is nothing for them to do.
    expect(taskSection(only().state)).toBe('waiting');
    expect(names()).toBe('stop,open');
    appGoes('active');
    expect(only()).toMatchObject({ id, state: { is: 'running' } });
    await lands(0);
    expect(only().state.is).toBe('done');
  });

  it('goes on by itself after Control Centre or a question of the system too, as the import does', async () => {
    const { only } = connect();
    const { intake, fails, lands } = picker(1);
    await startImport(library, async () => intake);
    appGoes('inactive');
    expect(only().state.is).toBe('running');
    await fails(0, 'cancelled');
    expect(only().state).toEqual({ is: 'waiting', reason: 'app-open' });
    appGoes('active');
    expect(only().state.is).toBe('running');
    await lands(0);
    expect(only().state.is).toBe('done');
  });

  it('looks 4 times a second while videos only come further, and at once when one is in', async () => {
    const { tasks, only } = connect();
    const { intake, moves, lands } = picker(2);
    await startImport(library, async () => intake);
    const upsert = vi.spyOn(tasks, 'upsert');
    for (let step = 1; step <= 100; step += 1) {
      await vi.advanceTimersByTimeAsync(10);
      moves(0, step / 200);
    }
    expect(upsert).toHaveBeenCalledTimes(4);
    await nextLook();
    expect(only().progress).toMatchObject({ done: 0.5 });
    upsert.mockClear();
    moves(0, 0.9);
    expect(upsert).not.toHaveBeenCalled();
    await lands(0);
    expect(only().progress).toMatchObject({ done: 1 });
    // The look that was still to come went with it.
    upsert.mockClear();
    await nextLook();
    expect(upsert).not.toHaveBeenCalled();
  });

  it('moves its time with a step, and not with every report', async () => {
    const { tasks, only } = connect();
    const { intake, moves } = picker(2);
    await startImport(library, async () => intake);
    const { id } = only();
    const megabyte = 1024 * 1024;
    const tickAfter = async (fraction: number | null, bytes: number | null) => {
      moves(0, fraction, bytes);
      await vi.advanceTimersByTimeAsync(1000);
      return tasks.tickedAt(id)! - NOW;
    };
    await vi.advanceTimersByTimeAsync(1000);
    expect(await tickAfter(0.5, null)).toBe(1000);
    expect(await tickAfter(0.5001, null)).toBe(1000);
    expect(await tickAfter(0.5011, null)).toBe(3000);
    expect(await tickAfter(null, 5 * megabyte)).toBe(4000);
    expect(await tickAfter(null, 5 * megabyte + 100)).toBe(4000);
    expect(await tickAfter(null, 6 * megabyte)).toBe(6000);
  });

  it('clears only the row while a video can still come in, and trying again in the review brings it back', async () => {
    const { tasks, only, actions } = connect();
    const { intake, fails, lands } = picker(1);
    await startImport(library, async () => intake);
    await fails(0, 'offline');
    actions().clear?.();
    expect(tasks.ids()).toEqual([]);
    expect(importJob()?.slots).toHaveLength(1);
    // The picker opens and closes: still the same import.
    await startImport(library, async () => null);
    expect(tasks.ids()).toEqual([]);
    retryImport();
    expect(only().state.is).toBe('running');
    await lands(0);
    expect(only().state.is).toBe('done');
  });

  it('shows new videos after the row of an earlier import was cleared', async () => {
    const { only, actions } = connect();
    const first = picker(1);
    await startImport(library, async () => first.intake);
    await first.fails(0, 'offline');
    actions().clear?.();
    await startImport(library, async () => picker(2).intake);
    expect(only()).toMatchObject({ title: words('title', 2), state: { is: 'running' } });
  });

  it('takes its row away when the library is no longer theirs, before the registry hears of it', async () => {
    const { tasks, only } = connect();
    const { intake, moves } = picker(2);
    await startImport(library, async () => intake);
    expect(only().state.is).toBe('running');
    libraryOwner = null;
    moves(0, 0.5);
    await nextLook();
    expect(tasks.owner()).toBe('alex');
    expect(tasks.ids()).toEqual([]);
  });

  it('leaves no stopped row when the import ended because its library went', async () => {
    const { tasks } = connect();
    await startImport(library, async () => picker(2).intake);
    libraryOwner = null;
    stopImport();
    expect(tasks.ids()).toEqual([]);
  });

  it('has failed when the phone filled up with the app away', async () => {
    const { only } = connect();
    const { intake, fails } = picker(1);
    await startImport(library, async () => intake);
    appGoes('background');
    await fails(0, 'full');
    expect(only().state).toMatchObject({ is: 'failed', reason: words('full') });
  });

  it('says when they were all here already, and goes when that is dismissed in the review', async () => {
    const { tasks, only } = connect();
    library.findRecording.mockResolvedValue('here');
    const { intake, lands } = picker(1);
    await startImport(library, async () => intake);
    await lands(0);
    expect(only().state).toEqual({ is: 'done', result: words('repeats', 1) });
    stopImport();
    expect(tasks.ids()).toEqual([]);
  });

  it('keeps the row that failed while the picker is open, and makes a new one for new videos', async () => {
    const { only } = connect();
    const first = picker(1);
    await startImport(library, async () => first.intake);
    await first.fails(0, 'unreadable');
    const failed = only();
    await startImport(library, async () => {
      expect(only()).toBe(failed);
      return null;
    });
    expect(only()).toBe(failed);
    await startImport(library, async () => picker(2).intake);
    expect(only()).toMatchObject({ id: `video-import:${NOW}-2`, title: words('title', 2), state: { is: 'running' } });
  });

  it('has no row for videos that only got a link: those are all in at once', async () => {
    const { tasks } = connect();
    const { intake } = picker(0, { linked: { landed: ['clip'], repeats: [] } });
    expect(await startImport(library, async () => intake)).toBe('started');
    expect(tasks.ids()).toEqual([]);
  });

  it('waits for the account, saves nothing, and shows nobody else', async () => {
    const disk = fakePhone();
    const { tasks, only } = connect(launch(disk));
    const { intake } = picker(2);
    await startImport(library, async () => intake);
    expect(tasks.ids()).toEqual([]);
    tasks.setOwner('alex');
    expect(only().state.is).toBe('running');
    stopImport();
    expect(only().state.is).toBe('stopped');
    expect(launch(disk, 'alex').ids()).toEqual([]);
    expect(disk.writes).toEqual([]);
    tasks.setOwner('sam');
    expect(tasks.ids()).toEqual([]);
    tasks.setOwner('alex');
    expect(tasks.ids()).toEqual([]);
  });

  it('writes nothing with the flag off', async () => {
    const disk = fakePhone();
    connect(launch(disk, 'alex', () => false));
    const { intake, fails } = picker(1);
    await startImport(library, async () => intake);
    await fails(0, 'unreadable');
    expect(disk.writes).toEqual([]);
  });

  it('goes to the review, and stops listening', async () => {
    const { tasks, actions } = connect();
    await startImport(library, async () => picker(1).intake);
    actions().open?.();
    expect(open).toHaveBeenCalledOnce();
    leave();
    const before = tasks.ids();
    stopImport();
    expect(tasks.get(before[0])?.state.is).toBe('running');
  });
});
