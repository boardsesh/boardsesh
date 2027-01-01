import { afterEach, beforeEach, expect, it, vi } from 'vitest';
// First, because it mocks what the others load.
import { anIPhone, closeCheckPhone, openCheckPhone, reads, tries } from './check-phone';
import { buildQueue, newPass } from '../../check-questions/queue';
import type { TurnScan } from '../../read-ending';
import type { ReviewClip } from '../../review';
import { needPhone } from '../../scan-rests';
import { lookAgainMs } from '../turn-check';
import { copies, filmed, lookAtFile, picks, settle, tall, tick } from './pipeline-phone';

// Several tries in one video of an import, from the look at it to the question about splitting.

vi.mock('react-native', async () => ({ AppState: (await import('./app-state')).appState }));
vi.mock('../../../share-video/look-at-video', () => ({ lookAtVideo: (uri: string) => lookAtFile(uri) }));

const LONG = 90;
const twoTries: TurnScan = { breaks: [{ before: 30_000, at: 40_000, after: 50_000 }], openedMs: 90_000 };
const oneTry: TurnScan = { breaks: [], openedMs: 90_000 };
const looks: { id: string; signal: AbortSignal; answer: (scan?: TurnScan) => Promise<void> }[] = [];

beforeEach(() => {
  openCheckPhone();
  looks.length = 0;
  tries.phone = {
    canRead: () => true,
    read: (_archive, clip, signal) =>
      new Promise((resolve) =>
        looks.push({
          id: clip.id,
          signal,
          answer: async (scan) => {
            resolve(scan);
            await settle();
          },
        }),
      ),
  };
});
afterEach(closeCheckPhone);

type World = Awaited<ReturnType<typeof anIPhone>>;
async function bringIn(world: World, seconds: readonly number[], climb?: typeof tall) {
  const { intake, land } = copies(seconds.length);
  await world.pipeline.start(picks(intake), climb && { preset: { climb } });
  for (const [index, length] of seconds.entries()) {
    await land(index, { filmedMs: filmed + index * 1000, seconds: length });
  }
}
const readAll = async () => {
  for (let index = 0; index < reads.length; index += 1) {
    await reads[index].answer({});
  }
};
/** The questions by the run's own context, as the Check step asks them. */
async function cards(world: World) {
  const { match, turns } = world.run() ?? {};
  const context = match!.context;
  expect(context.turns).toBe(turns);
  return buildQueue(await world.archive.reviewClips(), context, world.pipeline.pass() ?? newPass).cards;
}

it('asks about splitting a long video with two tries, and leaves a short one to its log', async () => {
  const world = await anIPhone();
  world.app.ticks = [tick()];
  await bringIn(world, [LONG, 11]);
  const [long, short] = world.clipIds();
  await readAll();
  // Its log settles it, but nobody files it before the look.
  expect(looks.map(({ id }) => id)).toEqual([long]);
  expect(world.saved().map(({ id }) => id)).toEqual([short]);
  expect(world.run()).toMatchObject({ phase: 'checking', filing: { beingRead: 1 } });
  await looks[0].answer(twoTries);
  expect(world.saved().map(({ id }) => id)).toEqual([short]);
  expect(await cards(world)).toMatchObject([
    { type: 'split-video', videoIds: [long], question: { params: { count: 2 } } },
  ]);
  expect(world.run()).toMatchObject({
    phase: 'needs-look',
    match: { needLook: new Set([long]) },
    // The reading of its end says nothing against it.
    check: { withdrawn: new Set() },
  });
});

it('files a long video with one try, or that could not be looked at, by its log', async () => {
  const world = await anIPhone();
  world.app.ticks = [tick()];
  await bringIn(world, [LONG, LONG]);
  await readAll();
  await looks[0].answer(oneTry);
  await looks[1].answer(undefined);
  expect(world.run()).toMatchObject({ phase: 'ready', turns: new Map() });
  expect(world.saved()).toHaveLength(2);
});

it('asks nothing about splitting on a phone that finds no tries', async () => {
  tries.phone = undefined;
  const world = await anIPhone();
  await bringIn(world, [LONG]);
  await readAll();
  expect(looks).toEqual([]);
  expect((await cards(world)).map(({ type }) => type)).toEqual(['which-climb']);
});

it('also looks at a video that was picked for a climb', async () => {
  const world = await anIPhone();
  await bringIn(world, [LONG], tall);
  await looks[0].answer(twoTries);
  expect((await cards(world)).map(({ type }) => type)).toEqual(['split-video']);
});

it('waits for the app, for whatever else needs the phone, and after Vision stopped', async () => {
  const world = await anIPhone();
  world.app.ticks = [tick()];
  await bringIn(world, [LONG]);
  await world.go('background');
  await world.go('active');
  await vi.advanceTimersByTimeAsync(lookAgainMs);
  await readAll();
  expect(looks).toHaveLength(1);
  await world.go('background');
  expect(looks[0].signal.aborted).toBe(true);
  await looks[0].answer(twoTries);
  expect(world.run()?.turns?.size ?? 0).toBe(0);
  expect(looks).toHaveLength(1);
  const letGo = needPhone();
  await world.go('active');
  expect(looks).toHaveLength(1);
  letGo();
  await settle();
  expect(looks).toHaveLength(2);
  await looks[1].answer({ breaks: 'cooling' });
  expect(looks).toHaveLength(2);
  expect(world.saved()).toEqual([]);
  await vi.advanceTimersByTimeAsync(lookAgainMs);
  await looks[2].answer({ breaks: 'cooling' });
  await vi.advanceTimersByTimeAsync(lookAgainMs);
  // It stays too hot, so nobody waits for it any longer.
  await looks[3].answer({ breaks: 'cooling' });
  await vi.advanceTimersByTimeAsync(10 * lookAgainMs);
  expect(looks).toHaveLength(4);
  expect(world.run()).toMatchObject({ phase: 'ready' });
  expect(world.saved()).toHaveLength(1);
});

it('keeps its own reservation but yields to a new camera or tester request', async () => {
  const world = await anIPhone();
  await bringIn(world, [LONG]);
  await readAll();
  const letGo = needPhone(looks[0].signal);
  expect(looks[0].signal.aborted).toBe(false);
  const releaseCamera = needPhone();
  expect(looks[0].signal.aborted).toBe(true);
  letGo();
  await looks[0].answer(twoTries);
  expect(looks).toHaveLength(1);
  releaseCamera();
  await settle();
  expect(looks[1].id).toBe(looks[0].id);
  await looks[1].answer(oneTry);
  expect(world.run()?.turns?.size ?? 0).toBe(0);
});

it('does not look in Low Power Mode, and stops with the run', async () => {
  const world = await anIPhone();
  await world.setLowPower(true);
  await bringIn(world, [LONG]);
  expect(looks).toEqual([]);
  expect(world.run()?.phase).not.toBe('checking');
  await world.setLowPower(false);
  await readAll();
  expect(looks).toHaveLength(1);
  world.pipeline.stop();
  expect(looks[0].signal.aborted).toBe(true);
  await looks[0].answer(twoTries);
  expect(world.run()).toMatchObject({ phase: 'stopped' });
  expect(world.run()?.turns?.size ?? 0).toBe(0);
});

it('leaves out a video that got its result meanwhile', async () => {
  const world = await anIPhone();
  await bringIn(world, [LONG, LONG]);
  const [, second] = world.clipIds();
  await readAll();
  await world.archive.updateReview([second], { outcome: 'try' } satisfies Partial<ReviewClip>);
  await world.tell('library');
  await looks[0].answer(oneTry);
  expect(looks).toHaveLength(1);
  expect(world.run()?.phase).toBe('needs-look');
});
