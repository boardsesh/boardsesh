import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
// First, because it mocks what the others load.
import { anIPhone, closeCheckPhone, openCheckPhone, reads } from '../../import-pipeline/__tests__/check-phone';
import { copies, filmed, lookAtFile, picks, settle } from '../../import-pipeline/__tests__/pipeline-phone';

// A Stop of an import holds up the look at leftover videos after the app starts again, by the journal in the database.

const app = vi.hoisted(() => ({ pipeline: null as unknown, read: vi.fn() }));
vi.mock('react-native', async () => ({
  AppState: (await import('../../import-pipeline/__tests__/app-state')).appState,
  Platform: { OS: 'ios' },
}));
vi.mock('expo-battery', () => ({
  isLowPowerModeEnabledAsync: async () => false,
  addLowPowerModeListener: () => ({ remove: () => {} }),
}));
vi.mock('../../../share-video/look-at-video', () => ({ lookAtVideo: (uri: string) => lookAtFile(uri) }));
vi.mock('../../can-split', () => ({ canFindTries: () => true, canSplit: () => true }));
vi.mock('../../read-ending', async (original) => ({ ...(await original<object>()), readTurns: app.read }));
vi.mock('../../import-pipeline/pipeline', () => ({
  importPipeline: new Proxy(
    {},
    {
      get:
        (_, name) =>
        (...args: unknown[]) =>
          (Reflect.get(app.pipeline as object, name) as (...given: unknown[]) => unknown)(...args),
    },
  ),
}));

import { leftoverTurns } from '../leftover-turns';

type World = Awaited<ReturnType<typeof anIPhone>>;
beforeEach(() => {
  openCheckPhone();
  app.read.mockReset().mockResolvedValue({ breaks: [] });
});
afterEach(closeCheckPhone);

/** An import of a video of 90 seconds, which the app was closed after. */
async function importedBefore({ isStopped }: { isStopped: boolean }) {
  const world = await anIPhone();
  const { intake, land } = copies(1);
  await world.pipeline.start(picks(intake));
  await land(0, { filmedMs: filmed, seconds: 90 });
  if (isStopped) {
    world.pipeline.stop();
  }
  await settle();
  world.relaunch();
  app.pipeline = world.pipeline;
  return world;
}
async function openCheck({ archive }: World) {
  const hide = leftoverTurns!.show();
  leftoverTurns!.bring(archive, await archive.reviewClips());
  await settle();
  return hide;
}

it('reads nothing after a restart until they ask, though the stopped run itself is not taken up', async () => {
  const world = await importedBefore({ isStopped: true });
  const hide = await openCheck(world);
  // Nobody read the journal yet.
  expect([world.pipeline.stoppedRun(), app.read.mock.calls.length]).toEqual([undefined, 0]);
  expect(await world.pipeline.resume()).toBe('nothing');
  await settle();
  expect(world.run()).toBeNull();
  expect(world.pipeline.stoppedRun()).toBe(world.storedRuns()[0].id);
  expect(app.read).not.toHaveBeenCalled();
  leftoverTurns!.ask();
  await settle();
  expect(app.read).toHaveBeenCalledOnce();
  hide();
});

it('reads after a restart when the last import was not stopped', async () => {
  const world = await importedBefore({ isStopped: false });
  // It was done, so it is not taken up either.
  world.db.prepare("UPDATE import_runs SET phase='failed'").run();
  const hide = await openCheck(world);
  await world.pipeline.resume();
  await settle();
  expect(world.pipeline.stoppedRun()).toBeNull();
  expect(app.read).toHaveBeenCalledOnce();
  hide();
});

describe('a check of how videos end that the climber stopped, and not the import', () => {
  /** The app is closed after it. `isDone`: everything of the import was filed, so its run is not taken up again. */
  async function checkStoppedBefore({ isDone }: { isDone: boolean }) {
    const world = await anIPhone();
    const { intake, land } = copies(1);
    await world.pipeline.start(picks(intake));
    await land(0, { filmedMs: filmed, seconds: 90 });
    expect(reads).toHaveLength(1);
    world.scan().stop();
    await settle();
    expect(world.storedRuns()).toMatchObject([{ phase: 'needs-look' }]);
    if (isDone) {
      world.db.prepare("UPDATE import_runs SET phase='ready'").run();
    }
    world.relaunch();
    app.pipeline = world.pipeline;
    expect(await world.pipeline.resume()).toBe(isDone ? 'nothing' : 'resumed');
    await settle();
    return world;
  }

  it.each([
    ['is done', true],
    ['still has questions', false],
  ])('holds up the look after a restart until they ask, when the import %s', async (_, isDone) => {
    const world = await checkStoppedBefore({ isDone });
    const hide = await openCheck(world);
    expect(app.read).not.toHaveBeenCalled();
    leftoverTurns!.ask();
    await settle();
    expect(app.read).toHaveBeenCalledOnce();
    hide();
  });

  it('no longer does once that check goes on', async () => {
    const world = await checkStoppedBefore({ isDone: false });
    const hide = await openCheck(world);
    expect(app.read).not.toHaveBeenCalled();
    void world.scan().start('import');
    await settle();
    await reads[0].answer({});
    expect(world.pipeline.stoppedRun()).toBeNull();
    expect(app.read).toHaveBeenCalledOnce();
    hide();
  });
});
