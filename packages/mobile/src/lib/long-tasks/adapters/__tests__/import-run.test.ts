// The row of an import, over the real pipeline, its journal, its copies and its iCloud queue, and next to the rows that
// those have on their own.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
// First: it stands in for the phone's files, also in `import-job`.
import {
  aPhone,
  copies,
  filmed,
  linking,
  lookAtFile,
  minute,
  picks,
  settle,
  tall,
  tick,
} from '../../../attempts/import-pipeline/__tests__/pipeline-phone';
import { retryImport, startImport, stopImport } from '../../../attempts/import-job';
import { canRetry, importJob, onImportComplete, subscribeImport } from '../../../attempts/import-job-state';
import type { ImportRun } from '../../../attempts/import-pipeline/state';
import type { ScanRunStatus } from '../../../attempts/ending-scan-engine';
import { fakePhone, launch } from '../../__tests__/task-fixture';

const phone = vi.hoisted(() => ({
  app: { currentState: 'active', listeners: new Set<(state: string) => void>() },
}));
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
vi.mock('../../../share-video/look-at-video', () => ({ lookAtVideo: (uri: string) => lookAtFile(uri) }));
vi.mock('../../../attempts/import-pipeline/pipeline', () => ({ importPipeline: {} }));
vi.mock('../../../attempts/ending-scan-engine', () => ({ endingScan: {} }));
vi.mock('../../../background-work/shared-work', () => ({ scanWork: {} }));
vi.mock('../../../attempts/cloud-downloads', () => ({ cloudDownloads: vi.fn() }));
vi.mock('../open-imported', () => ({ openImported: vi.fn() }));
vi.mock('../../../../components/attempts/open-review', () => ({ showReview: vi.fn() }));

import { connectCloudDownloads } from '../cloud-download';
import { connectEndingScan } from '../ending-scan';
import { connectImportRun, type ImportRunIO } from '../import-run';
import { importStep } from '../import-run-record';
import { jobOfReview, publishRun } from '../run-owned-work';
import { connectVideoImport, partsInTheAir, progressMark } from '../video-import';
import { checkingRun, PHASES, runOf } from './import-run-fixture';

type World = Awaited<ReturnType<typeof aPhone>>;
const OWNER = 'alex';
let leaves: (() => void)[] = [];
const leave = () => {
  leaves.forEach((stop) => stop());
  leaves = [];
};

const counts = { owner: OWNER, asker: 'review' as const, checked: 1, total: 3, likely: 0, startedAt: 1, resumedAt: 1 };
/** The check of how videos end, which a test moves. */
function fakeScan() {
  const listeners = new Set<() => void>();
  let run: { id: string; status: ScanRunStatus; updatedAt: number } | null = null;
  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  };
  return {
    isOnCard: false,
    run: () => run && { ...run, ...counts },
    subscribe,
    say: (id: string, status: ScanRunStatus) => {
      run = { id, status, updatedAt: 1 };
      listeners.forEach((listener) => listener());
    },
  };
}

/** Every adapter that could have a row for the same videos, in the order the app connects them. */
function connect(world: World, tasks = launch(fakePhone(), OWNER)) {
  const scan = fakeScan();
  const open = vi.fn();
  let faked: ImportRun | null = null;
  const fakes = new Set<() => void>();
  const theirs = { owner: OWNER as string | null };
  const io: ImportRunIO = {
    tasks,
    run: () => faked ?? world.run(),
    subscribe: (listener) => {
      fakes.add(listener);
      const stop = world.pipeline.subscribe(listener);
      return () => {
        fakes.delete(listener);
        stop();
      };
    },
    owner: () => theirs.owner,
    phases: PHASES,
    files: () => {
      const job = importJob();
      return job ? { inTheAir: partsInTheAir(job), mark: progressMark(job) } : { inTheAir: 0, mark: '' };
    },
    subscribeFiles: subscribeImport,
    scan: () => scan.run()?.status ?? null,
    isKeptRunning: () => scan.isOnCard,
    subscribeAround: (listener) => {
      phone.app.listeners.add(listener);
      const stop = scan.subscribe(listener);
      return () => {
        phone.app.listeners.delete(listener);
        stop();
      };
    },
    isAway: () => phone.app.currentState !== 'active',
    canRetry: ({ videos }) =>
      importJob()?.phase === 'done' &&
      (importJob()?.slots.some(canRetry) ?? false) &&
      videos.some(({ state }) => state === 'failed'),
    actions: {
      stop: world.pipeline.stop,
      retry: () => void world.pipeline.resume(),
      open: ({ state }) => open(importStep(state)),
    },
    now: Date.now,
  };
  const { queue } = world.cloud();
  leaves = [
    connectImportRun(io),
    connectEndingScan({
      tasks,
      scan: {
        state: () => ({ run: scan.run() }),
        subscribe: scan.subscribe,
        start: async () => {},
        stop: () => {},
        setAside: () => {},
        clearRun: () => {},
      },
      isKeptRunning: () => scan.isOnCard,
      onCardChange: () => () => {},
      open: () => {},
    }),
    connectVideoImport({
      tasks,
      job: () => jobOfReview(importJob()),
      subscribe: subscribeImport,
      onComplete: onImportComplete,
      owner: () => OWNER,
      isAway: () => phone.app.currentState !== 'active',
      isIos: true,
      actions: { stop: stopImport, retry: retryImport, open: () => {} },
      now: Date.now,
    }),
    connectCloudDownloads({
      tasks,
      library: () => ({
        owner: OWNER,
        downloads: {
          queue,
          subscribe: (listener) => queue.subscribe(listener),
          add: vi.fn(),
          stopAll: (kept) => queue.cancel(...[...queue.current().items.keys()].filter((id) => !kept?.has(id))),
        },
      }),
      onLibraryChange: () => () => {},
      isAway: () => false,
      now: Date.now,
    }),
  ];
  const only = () => {
    expect(tasks.ids()).toHaveLength(1);
    return tasks.get(tasks.ids()[0])!;
  };
  return {
    tasks,
    scan,
    open,
    queue,
    only,
    names: () => tasks.actionNames(only().id),
    act: () => tasks.actions(only().id),
    /** Runs that this version's pipeline can't have yet. */
    fake: (run: ImportRun | null) => {
      faked = run;
      fakes.forEach((listener) => listener());
    },
    signOut: () => {
      theirs.owner = null;
    },
  };
}
const appGoes = (state: string) => {
  phone.app.currentState = state;
  phone.app.listeners.forEach((listener) => listener(state));
};

/** How many rows there were at every change. */
function watchRows(tasks: ReturnType<typeof launch>) {
  const counts = new Set<number>();
  leaves.push(tasks.subscribeIds(() => counts.add(tasks.ids().length)));
  return counts;
}

beforeEach(() => {
  vi.useFakeTimers({ now: filmed + 60 * minute });
  phone.app.currentState = 'active';
});
afterEach(() => {
  leave();
  publishRun(null);
  stopImport();
  vi.useRealTimers();
});

describe('one import is one row', () => {
  it('has the same id from the first link to the last match, over copies and iCloud', async () => {
    const world = await aPhone();
    world.app.ticks = [tick()];
    const { tasks, only } = connect(world);
    const counts = watchRows(tasks);
    const steps: string[] = [];
    const note = () => {
      const { progress } = only();
      const step = progress.type === 'phases' ? (progress.phases[progress.current]?.id ?? 'over') : 'none';
      if (steps.at(-1) !== step) {
        steps.push(step);
      }
    };
    leaves.push(world.pipeline.subscribe(() => tasks.ids().length > 0 && note()));
    const { intake, land } = copies(1);
    await world.pipeline.start(linking(['one'], { rest: intake, onLinked: ([id]) => world.app.onlyInCloud.add(id) }));
    await settle();
    const { id, createdAt } = only();
    expect(id).toBe(`video-import:${world.run()?.id}`);
    // The job is there, and the row of the review for it is not.
    expect(importJob()).not.toBeNull();
    await land(0);
    expect(world.run()?.phase).toBe('fetching-cloud');
    expect(world.cloud().queue.current().items.size).toBe(1);
    expect(only().id).toBe(id);
    world.bring([...world.app.onlyInCloud][0]);
    await settle();
    expect(only()).toMatchObject({ id, createdAt, state: { is: 'done' }, title: { key: 'bulk.run.ready' } });
    expect(steps).toEqual(['getting', 'copying', 'fetching-cloud', 'matching', 'over']);
    // Never two, and never a gap.
    expect([...counts]).toEqual([1]);
  });

  it('has no row while the picker is open, and leaves the one from before', async () => {
    const world = await aPhone();
    const { tasks, only } = connect(world);
    const first = copies(1);
    await world.pipeline.start(picks(first.intake));
    await first.fail(0, 'offline');
    const failed = only();
    expect(failed.state.is).toBe('failed');
    await world.pipeline.start(async () => {
      await settle();
      expect(only()).toBe(failed);
      return null;
    });
    await settle();
    expect(tasks.ids()).toEqual([failed.id]);
    await world.pipeline.start(picks(copies(2).intake));
    await settle();
    expect(only()).toMatchObject({ state: { is: 'running' }, title: { params: { count: 2 } } });
    expect(only().id).not.toBe(failed.id);
  });

  it('leaves the row of an import that the review started alone', async () => {
    const world = await aPhone();
    const { only } = connect(world);
    await startImport(world.archive, async () => copies(2).intake);
    await settle();
    expect(only()).toMatchObject({ progress: { type: 'units', total: 2 }, notifyOnDone: 'never' });
  });

  it('leaves videos that the climber got from iCloud their own row, also next to an import', async () => {
    const world = await aPhone();
    const { tasks, queue } = connect(world);
    queue.add(['other'], { mayUseData: false });
    await settle();
    expect(tasks.ids().map((id) => tasks.get(id)?.kind)).toEqual(['cloud-download']);
    await world.pipeline.start(linking(['one'], { onLinked: ([id]) => world.app.onlyInCloud.add(id) }));
    await settle();
    const kinds = tasks.ids().map((id) => tasks.get(id)?.kind);
    expect(new Set(kinds)).toEqual(new Set(['cloud-download', 'video-import']));
    const cloudRow = tasks.ids().find((id) => tasks.get(id)?.kind === 'cloud-download')!;
    expect(tasks.get(cloudRow)?.title).toMatchObject({ params: { count: 1 } });
    // Its Stop is not for the import.
    tasks.actions(cloudRow).stop?.();
    await settle();
    expect(queue.current().items.has([...world.app.onlyInCloud][0])).toBe(true);
    expect(world.run()?.phase).toBe('fetching-cloud');
  });

  it('gives a video that an import is through with back to the iCloud row', async () => {
    const world = await aPhone();
    const { tasks, queue, fake } = connect(world);
    queue.add(['clip-0'], { mayUseData: false });
    fake(runOf({ phase: 'fetching-cloud', videos: [{ ...runOf().videos[0], state: 'landed', clipId: 'clip-0' }] }));
    expect(tasks.ids()).toEqual(['video-import:one']);
    fake(runOf({ phase: 'stopped', videos: [{ ...runOf().videos[0], state: 'landed', clipId: 'clip-0' }] }));
    expect(new Set(tasks.ids().map((id) => tasks.get(id)?.kind))).toEqual(new Set(['cloud-download', 'video-import']));
  });

  it('has the check in the same row, and none for the check once both are over', async () => {
    const world = await aPhone();
    const { tasks, only, scan, fake } = connect(world);
    fake(checkingRun(0, 12));
    const counts = watchRows(tasks);
    scan.isOnCard = true;
    scan.say('7', 'running');
    expect(only()).toMatchObject({ kind: 'video-import', tier: { is: 'keeps-going', via: 'system-card' } });
    scan.isOnCard = false;
    scan.say('7', 'cooling');
    expect(only()).toMatchObject({ state: { is: 'paused', by: 'heat' }, tier: { is: 'needs-app-open' } });
    scan.say('7', 'done');
    fake({ ...checkingRun(12, 12), phase: 'ready' });
    expect(only()).toMatchObject({ kind: 'video-import', state: { is: 'done' } });
    expect([...counts]).toEqual([]);
    // One that the review starts later is its own.
    scan.say('8', 'running');
    expect(tasks.ids()).toContain('ending-scan:8');
  });

  it('shows a check that goes on after its import was stopped', async () => {
    const world = await aPhone();
    const { tasks, scan, fake } = connect(world);
    fake(checkingRun(0, 12));
    scan.say('7', 'running');
    fake({ ...checkingRun(1, 12), phase: 'stopped' });
    scan.say('7', 'stopped');
    expect(tasks.ids()).toEqual(['video-import:one']);
    scan.say('7', 'running');
    expect(tasks.ids()).toContain('ending-scan:7');
  });
});

describe('what the row can do', () => {
  it('stops the import and keeps what is in', async () => {
    const world = await aPhone();
    const { only, names, act, open, tasks } = connect(world);
    const { intake, land } = copies(2);
    await world.pipeline.start(picks(intake));
    await land(0);
    expect(names()).toBe('stop,open');
    act().open?.();
    act().stop?.();
    await settle();
    expect(world.run()?.phase).toBe('stopped');
    expect(world.states()).toContain('landed');
    expect(only()).toMatchObject({ state: { is: 'stopped' }, progress: { type: 'phases', current: 1 } });
    expect(names()).toBe('clear,open');
    act().open?.();
    expect(open.mock.calls).toEqual([['working'], ['done']]);
    act().clear?.();
    expect(tasks.ids()).toEqual([]);
    appGoes('active');
    expect(tasks.ids()).toEqual([]);
  });

  it('tries again under the same id, also from a row that was cleared', async () => {
    const world = await aPhone();
    const { only, names, act, tasks } = connect(world);
    const { intake, fail } = copies(1);
    await world.pipeline.start(picks(intake));
    await fail(0, 'offline');
    const { id } = only();
    expect(only().state).toMatchObject({ is: 'failed', isRetryable: true, reason: { key: 'bulk.arriving.offline' } });
    expect(names()).toBe('retry,clear,open');
    const { retry, clear } = act();
    clear?.();
    expect(tasks.ids()).toEqual([]);
    retry?.();
    await settle();
    expect(only()).toMatchObject({ id, state: { is: 'running' } });
  });

  it('opens at the videos that need a look, which can be stopped but not cleared', async () => {
    const world = await aPhone();
    const { only, names, act, open } = connect(world);
    await world.pipeline.start(linking(['one', 'two']));
    await settle();
    expect(world.run()?.phase).toBe('needs-look');
    expect(only().title).toEqual({ namespace: 'video', key: 'bulk.run.needLookAlone', params: { count: 2 } });
    expect(names()).toBe('stop,open');
    act().open?.();
    expect(open).toHaveBeenCalledWith('check');
    const { id } = only();
    const waiting = world.run()!.videos.flatMap(({ clipId }) => clipId ?? []);
    await world.archive.updateReview(waiting, { project: tall, outcome: 'try' });
    await world.archive.finishReview(waiting);
    await world.tell('library');
    await vi.advanceTimersByTimeAsync(300);
    await settle();
    expect(only()).toMatchObject({ id, state: { is: 'done' }, title: { key: 'bulk.run.ready', params: { count: 2 } } });
    expect(names()).toBe('clear,open');
  });

  it('waits while its copies need the app to come back', async () => {
    const world = await aPhone();
    const { only, names } = connect(world);
    const { intake, fail } = copies(1);
    await world.pipeline.start(picks(intake));
    appGoes('background');
    await fail(0, 'unreadable');
    expect(only().state).toEqual({ is: 'waiting', reason: 'app-open' });
    // The pipeline has nothing to stop: all of it failed.
    expect(only().canStop).toBe(false);
    expect(names()).toBe('clear,open');
  });

  it('can still be stopped while some copies wait for the app and others are in', async () => {
    const world = await aPhone();
    const { only, names } = connect(world);
    const { intake, land, fail } = copies(2);
    await world.pipeline.start(picks(intake));
    await land(0);
    appGoes('background');
    await fail(1, 'unreadable');
    expect(only()).toMatchObject({ state: { is: 'waiting', reason: 'app-open' }, canStop: true });
    expect(names()).toBe('stop,open');
  });
});

describe('time and what it costs', () => {
  it('looks 4 times a second while files only come further', async () => {
    const world = await aPhone();
    const { only, tasks } = connect(world);
    let moves: (progress: { index: number; fraction: number | null; bytes: number | null }) => void = () => {};
    const { intake } = copies(2, {
      onProgress: (listener) => {
        moves = listener;
        return () => {};
      },
    });
    await world.pipeline.start(picks(intake));
    await settle();
    await vi.advanceTimersByTimeAsync(250);
    const { id, updatedAt } = only();
    const upsert = vi.spyOn(tasks, 'upsert');
    for (let step = 1; step <= 100; step += 1) {
      await vi.advanceTimersByTimeAsync(10);
      moves({ index: 0, fraction: step / 200, bytes: null });
    }
    await vi.advanceTimersByTimeAsync(250);
    expect(upsert.mock.calls.length).toBeLessThanOrEqual(6);
    expect(only().progress).toMatchObject({ phaseFraction: 0.25 });
    expect(tasks.tickedAt(id)!).toBeGreaterThan(updatedAt);
  });
});

describe('restarts and accounts', () => {
  it('comes back from the journal under the same id, and nothing of it is saved', async () => {
    const world = await aPhone();
    const disk = fakePhone();
    const before = connect(world, launch(disk, OWNER));
    const items = [{ assetId: 'a' }, { assetId: 'b' }];
    const { intake, land } = copies(2, { items });
    await world.pipeline.start(picks(intake));
    await land(0);
    const { id, createdAt } = before.only();
    leave();
    await vi.advanceTimersByTimeAsync(5000);
    const again = copies(1);
    world.restart({ reopen: async () => again.intake });
    stopImport();
    await settle();
    const after = connect(world, launch(disk, OWNER));
    expect(after.tasks.ids()).toEqual([]);
    expect(await world.pipeline.resume()).toBe('resumed');
    await settle();
    expect(after.only()).toMatchObject({ id, createdAt, state: { is: 'running' }, title: { params: { count: 2 } } });
    expect(disk.writes).toEqual([]);
  });

  it('goes with its climber, and is nobody else’s', async () => {
    const world = await aPhone();
    const { tasks, only, signOut } = connect(world);
    await world.pipeline.start(picks(copies(2).intake));
    await settle();
    expect(only().owner).toBe(OWNER);
    tasks.setOwner('sam');
    expect(tasks.ids()).toEqual([]);
    tasks.setOwner(OWNER);
    expect(only().state.is).toBe('running');
    // The library can go first.
    signOut();
    appGoes('active');
    expect(tasks.ids()).toEqual([]);
  });
});
