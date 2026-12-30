import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  anIPhone,
  closeCheckPhone,
  openCheckPhone,
  reads,
} from '../../../attempts/import-pipeline/__tests__/check-phone';
import { copies, lookAtFile, picks, settle, tick } from '../../../attempts/import-pipeline/__tests__/pipeline-phone';
import { subscribeArchive } from '../../../attempts/changes';
import { fakePhone, launch } from '../../__tests__/task-fixture';
import { connectEndNotices } from '../../end-notices';
import { connectEndingScan } from '../ending-scan';
import { connectImportRun } from '../import-run';
import { publishRun } from '../run-owned-work';
import { PHASES } from './import-run-fixture';

// What an import filed in Low Power Mode is read later. The climber hears of a finished import once.

vi.mock('react-native', async () => ({
  AppState: (await import('../../../attempts/import-pipeline/__tests__/app-state')).appState,
  Platform: { OS: 'ios' },
}));
vi.mock('../../../share-video/look-at-video', () => ({ lookAtVideo: (uri: string) => lookAtFile(uri) }));
vi.mock('../../../attempts/import-pipeline/pipeline', () => ({ importPipeline: {} }));
vi.mock('../../../attempts/cloud-downloads', () => ({ cloudDownloads: vi.fn() }));
vi.mock('../../../background-work/shared-work', () => ({
  importWork: { onCardChange: () => () => {} },
  scanWork: { onCardChange: () => () => {}, isOnCard: () => false, isBeginning: () => false },
}));
vi.mock('../../../../components/attempts/open-review', () => ({ showReview: vi.fn() }));
vi.mock('../open-imported', () => ({ openImported: vi.fn() }));

const OWNER = 'alex';
/** Contradicts a logged attempt. */
const LIKE_A_SEND = { anchorMs: 8000, rank: 0.95 };

type World = Awaited<ReturnType<typeof anIPhone>>;
let leaves: (() => void)[] = [];
const leave = () => leaves.splice(0).forEach((stop) => stop());

beforeEach(openCheckPhone);
afterEach(() => {
  leave();
  publishRun(null);
  closeCheckPhone();
});

/** The rows of the import and of its check, over what the pipeline really does. `told` outlives a restart. */
function connect(world: World, told = new Set<string>()) {
  leave();
  const tasks = launch(fakePhone(), OWNER);
  const scan = world.scan();
  const show = vi.fn(async () => true);
  leaves = [
    connectImportRun({
      tasks,
      run: world.run,
      subscribe: world.pipeline.subscribe,
      owner: () => OWNER,
      phases: [...PHASES, 'checking'],
      files: () => ({ inTheAir: 0, mark: '' }),
      subscribeFiles: () => () => {},
      scan: () => scan.state().run?.status ?? null,
      isKeptRunning: () => false,
      importTier: () => ({ is: 'needs-app-open' }),
      subscribeAround: scan.subscribe,
      isAway: () => false,
      canRetry: () => false,
      actions: { stop: world.pipeline.stop, retry: () => {}, resumeCheck: () => {}, open: () => {} },
      now: Date.now,
    }),
    connectEndingScan({ tasks, scan, isKeptRunning: () => false, onCardChange: () => () => {}, open: () => {} }),
    connectEndNotices({
      kind: 'video-import',
      tasks,
      isAway: () => true,
      mayShow: async () => true,
      show,
      told: { has: (id) => told.has(id), add: (id) => void told.add(id) },
    }).leave,
  ];
  /** Every row there was since. */
  const seen = new Set<string>();
  leaves.push(tasks.subscribeIds(() => tasks.ids().forEach((id) => seen.add(id))));
  return { tasks, show, told, seen };
}

/** Two takes of one attempt log, filed in Low Power Mode. */
async function filedUnread() {
  const world = await anIPhone();
  world.app.ticks = [tick()];
  await world.setLowPower(true);
  const app = connect(world);
  const { intake, land } = copies(2);
  await world.pipeline.start(picks(intake));
  // Long enough for a message.
  await vi.advanceTimersByTimeAsync(60_000);
  await land(0);
  await land(1);
  await vi.advanceTimersByTimeAsync(1000);
  const [id] = app.tasks.ids();
  expect(app.tasks.ids()).toHaveLength(1);
  expect(app.tasks.get(id)?.state).toEqual({ is: 'done' });
  return { world, id, ...app };
}
async function readBoth() {
  await reads[0].answer({});
  await reads[1].answer(LIKE_A_SEND);
  await vi.advanceTimersByTimeAsync(1000);
}

it('leaves the row of a finished import as it was, and says that it is done once', async () => {
  const { world, id, tasks, show } = await filedUnread();
  const states = new Set<string | undefined>();
  leaves.push(tasks.subscribeTask(id, () => states.add(tasks.get(id)?.state.is)));
  await world.setLowPower(false);
  expect(reads).toHaveLength(1);
  expect(tasks.ids()).toEqual([id]);
  await readBoth();
  expect(tasks.ids()).toEqual([id]);
  expect([...states].every((is) => is === 'done')).toBe(true);
  expect(show).toHaveBeenCalledOnce();
});

it('leaves a row that was cleared away', async () => {
  const { world, id, tasks, seen, show } = await filedUnread();
  tasks.actions(id).clear?.();
  expect(tasks.ids()).toEqual([]);
  seen.clear();
  await world.setLowPower(false);
  await readBoth();
  expect([...seen, ...tasks.ids()]).toEqual([]);
  expect(show).toHaveBeenCalledOnce();
});

it('shows no row for it after a restart', async () => {
  const { world, told } = await filedUnread();
  world.relaunch();
  const { tasks, seen, show } = connect(world, told);
  await world.setLowPower(false);
  await world.pipeline.resume();
  await settle();
  expect(reads).toHaveLength(1);
  // What an open Done reads each time that the library changed.
  const seenByDone: boolean[][] = [];
  leaves.push(
    subscribeArchive(() => {
      void world.pipeline.filedForYou().then((filed) => seenByDone.push(filed.map(({ doubt }) => doubt)));
    }),
  );
  await readBoth();
  expect(await world.pipeline.filedForYou()).toMatchObject([{ doubt: false }, { doubt: true }]);
  expect(seenByDone).toEqual([[false, true]]);
  expect([...seen, ...tasks.ids()]).toEqual([]);
  expect(show).not.toHaveBeenCalled();
});
