import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  aPhone,
  copies,
  filmed,
  linking,
  lookAtFile,
  minute,
  picks,
  settle,
  tall as project,
  tick,
} from './pipeline-phone';
import { stopImport } from '../../import-job';

vi.mock('react-native', () => ({
  AppState: { currentState: 'active', addEventListener: () => ({ remove: () => {} }) },
}));
vi.mock('../../../share-video/look-at-video', () => ({ lookAtVideo: (uri: string) => lookAtFile(uri) }));

beforeEach(() => {
  vi.useFakeTimers({ now: filmed + 60 * minute });
});
afterEach(() => {
  stopImport();
  vi.useRealTimers();
});

type World = Awaited<ReturnType<typeof aPhone>>;
/** The app hears of the change, and the run looks a moment later. */
async function changed(world: World) {
  await world.tell('library');
  await vi.advanceTimersByTimeAsync(300);
  await settle();
}
const landedOf = (world: World) => world.run()!.videos.flatMap(({ clipId }) => clipId ?? []);
const file = (world: World, ids: string[]) =>
  world.archive.finishReview(ids, new Map(ids.map((id) => [id, { project, outcome: 'try' as const }])));

/** Three videos and no log about any of them. */
async function threeToLookAt() {
  const world = await aPhone();
  await world.pipeline.start(linking(['one', 'two', 'three']));
  await settle();
  expect(world.run()?.phase).toBe('needs-look');
  expect(world.run()?.match?.needLook.size).toBe(3);
  return world;
}

it('counts down with every video that is filed, and is ready after the last', async () => {
  const world = await threeToLookAt();
  const phases = new Set<string | undefined>();
  world.pipeline.subscribe(() => phases.add(world.run()?.phase));
  const [first, ...others] = landedOf(world);
  await file(world, [first]);
  await changed(world);
  expect([...world.run()!.match!.needLook]).toEqual(others);
  expect(world.run()?.phase).toBe('needs-look');
  await file(world, others);
  await changed(world);
  expect(world.run()?.match?.needLook.size).toBe(0);
  // Never at work in between: its row would start over.
  expect([...phases]).toEqual(['needs-look', 'ready']);
  expect(world.storedRuns()).toMatchObject([{ phase: 'ready' }]);
  expect(world.listening()).toBe(1);
});

it('asks the logbook once for changes that come together, and never for those of other videos', async () => {
  const world = await threeToLookAt();
  await changed(world);
  world.readTicks.mockClear();
  await changed(world);
  expect(world.readTicks).not.toHaveBeenCalled();
  const [first, second] = landedOf(world);
  await file(world, [first]);
  await world.tell('library');
  await file(world, [second]);
  await changed(world);
  expect(world.readTicks).toHaveBeenCalledOnce();
});

it('finds what a new log says about the rest', async () => {
  const world = await threeToLookAt();
  const [first] = landedOf(world);
  world.app.ticks = [tick()];
  await file(world, [first]);
  await changed(world);
  expect(world.run()).toMatchObject({ phase: 'ready', filing: { autoFiled: 2, needsLook: 0 } });
  expect(world.run()?.match?.sure.size).toBe(2);
  // Sure by now, so they are filed like any other.
  expect(world.saved().filter(({ filedBy }) => filedBy?.label === 'log')).toHaveLength(2);
  expect(await world.archive.reviewClips()).toEqual([]);
});

it('keeps the match it has when the logbook can not be read, and reads it at the next change', async () => {
  const world = await threeToLookAt();
  const [first, ...others] = landedOf(world);
  world.app.ticks = [tick()];
  world.readTicks.mockRejectedValue(new Error('locked'));
  await file(world, [first]);
  await changed(world);
  await vi.advanceTimersByTimeAsync(20_000);
  expect(world.run()).toMatchObject({ phase: 'needs-look', match: { isLogbookKnown: true } });
  expect([...world.run()!.match!.needLook]).toEqual(others);
  expect(world.saved()).toHaveLength(1);
  world.readTicks.mockImplementation(async () => world.app.ticks);
  await world.tell('front');
  await settle();
  expect(world.run()).toMatchObject({ phase: 'ready', filing: { autoFiled: 2 } });
});

it('goes on with the full match while offline, less what was filed, and matches again with the signal', async () => {
  const world = await threeToLookAt();
  const [first, ...others] = landedOf(world);
  world.app.isOffline = true;
  world.app.ticks = [tick()];
  await file(world, [first]);
  await changed(world);
  expect(world.run()).toMatchObject({ phase: 'needs-look', isOffline: false });
  expect([...world.run()!.match!.needLook]).toEqual(others);
  expect(world.run()?.match?.sure.size).toBe(0);
  world.app.isOffline = false;
  await world.tell('network');
  await vi.advanceTimersByTimeAsync(300);
  await settle();
  expect(world.run()?.phase).toBe('ready');
});

it('needs only an answer for videos that all go on one climb', async () => {
  const world = await aPhone();
  const { intake, land } = copies(2);
  await world.pipeline.start(picks(intake), { preset: { climb: { ...project, climbUuid: 'other' }, outcome: 'try' } });
  await land(0);
  // This one got another climb and no result while the second was still on its way.
  const [id] = landedOf(world);
  await world.archive.updateReview([id], { project, outcome: null });
  await land(1);
  expect([...world.run()!.match!.needLook]).toEqual([id]);
  await world.archive.updateReview([id], { outcome: 'send' });
  await changed(world);
  expect(world.run()?.phase).toBe('ready');
});

it.each(['stopped', 'replaced', 'gone with its climber'])('stops listening for a run that is %s', async (what) => {
  const world = await threeToLookAt();
  // The engine has one of its own.
  expect(world.listening()).toBe(2);
  if (what === 'stopped') {
    world.pipeline.stop();
  } else if (what === 'replaced') {
    await world.pipeline.start(picks(copies(1).intake));
  } else {
    world.app.archive = null;
    vi.spyOn(world.archive, 'current').mockReturnValue(false);
    await world.tell('library');
    expect(world.run()).toBeNull();
  }
  await settle();
  expect(world.listening()).toBe(1);
});

it('sees what was filed while a picker was open that they backed out of', async () => {
  const world = await threeToLookAt();
  await changed(world);
  const waiting = landedOf(world);
  let close = () => {};
  const closed = new Promise<void>((resolve) => {
    close = resolve;
  });
  const starting = world.pipeline.start(async () => {
    await closed;
    return null;
  });
  await file(world, waiting);
  await changed(world);
  close();
  await starting;
  await vi.advanceTimersByTimeAsync(300);
  await settle();
  expect(world.run()?.phase).toBe('ready');
});
