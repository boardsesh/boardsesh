import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EndingReading } from '../../../../../modules/attempt-storage/src';
// First, because it mocks what the others load.
import { anIPhone, closeCheckPhone, openCheckPhone, reads } from './check-phone';
import { newPass } from '../../check-questions/queue';
import { planRemoval, removeConfirmed } from '../../cleanup';
import { library, phoneStorage } from '../../__tests__/linked-archive';
import { scanRun } from '../../scan-run';
import { filmed, linking, lookAtFile, settle, tall, tick } from './pipeline-phone';

// Videos that were filed before any check read them. They still get their turn.

vi.mock('react-native', async () => ({ AppState: (await import('./app-state')).appState }));
vi.mock('../../../share-video/look-at-video', () => ({ lookAtVideo: (uri: string) => lookAtFile(uri) }));

/** Contradicts a logged attempt. */
const LIKE_A_SEND: EndingReading = { anchorMs: 8000, rank: 0.95 };

beforeEach(openCheckPhone);
afterEach(closeCheckPhone);

type World = Awaited<ReturnType<typeof anIPhone>>;
const savedIds = (world: World) => world.saved().map(({ id }) => id);
const doubts = async (world: World) => (await world.pipeline.filedForYou()).map(({ doubt }) => doubt);

/** Two takes of one attempt log, filed in Low Power Mode. */
async function filedUnread() {
  const world = await anIPhone();
  world.app.ticks = [tick()];
  await world.setLowPower(true);
  await world.bringIn(2);
  const ids = world.clipIds();
  expect(savedIds(world)).toEqual(ids);
  expect(world.run()).toMatchObject({ phase: 'ready', check: { hold: 'low-power' }, filing: { autoFiled: 2 } });
  return { world, ids };
}

describe('after Low Power Mode', () => {
  it('reads what was filed without it, and marks the one that looks like something else', async () => {
    const { world, ids } = await filedUnread();
    const phases = new Set<string | undefined>();
    world.pipeline.subscribe(() => phases.add(world.run()?.phase));
    await world.setLowPower(false);
    expect(world.checks()).toEqual(['reading', 'waiting']);
    // No card, no message, and the phone may lock itself.
    expect(scanRun.now()).toBeNull();
    await reads[0].answer({});
    await reads[1].answer(LIKE_A_SEND);
    expect(savedIds(world)).toEqual(ids);
    expect(world.saved().map(({ outcome }) => outcome)).toEqual(['try', 'try']);
    expect(await doubts(world)).toEqual([false, true]);
    expect(world.run()).toMatchObject({ filing: { autoFiled: 2, needsLook: 1 } });
    // The import was done before, and stays so.
    expect([...phases]).toEqual(['ready']);
  });

  it('does so after a restart too, without the logbook, and only once', async () => {
    const { world } = await filedUnread();
    world.app.isOffline = true;
    world.relaunch();
    // The import is done, so nobody sees it again.
    const told = vi.fn();
    world.pipeline.subscribe(() => told(world.run()));
    expect(await world.pipeline.resume()).toBe('nothing');
    await settle();
    expect(reads).toEqual([]);
    await world.setLowPower(false);
    await world.pipeline.resume();
    expect(reads).toHaveLength(1);
    await reads[0].answer({});
    await reads[1].answer({});
    expect(world.run()).toBeNull();
    expect(told.mock.calls.flat().every((run) => run === null)).toBe(true);
    expect(world.storedFilings()).toMatchObject([{ isChecked: 1 }, { isChecked: 1 }]);
    world.relaunch();
    expect(await world.pipeline.resume()).toBe('nothing');
    await settle();
    expect(reads).toEqual([]);
  });

  it('keeps a doubt from after a restart with the video', async () => {
    const { world } = await filedUnread();
    world.relaunch();
    await world.pipeline.resume();
    await world.setLowPower(false);
    await reads[0].answer(LIKE_A_SEND);
    await reads[1].answer({});
    expect(await doubts(world)).toEqual([true, false]);
    expect(world.run()).toBeNull();
    expect(world.storedRuns()).toMatchObject([{ phase: 'ready' }]);
  });

  it('leaves alone what they said about one climb themselves', async () => {
    const world = await anIPhone();
    const climb = { ...tall, tickUuid: null };
    await world.pipeline.start(linking(['one']), { preset: { climb, outcome: 'try' } });
    await settle();
    expect(world.saved()).toHaveLength(1);
    world.relaunch();
    expect(await world.pipeline.resume()).toBe('nothing');
    await settle();
    expect(reads).toEqual([]);
  });

  it('makes way for the next import, whose videos are read first', async () => {
    const { world } = await filedUnread();
    world.relaunch();
    await world.setLowPower(false);
    await world.pipeline.resume();
    await settle();
    expect(reads).toHaveLength(1);
    await world.bringIn(1, filmed + 5000);
    const [id] = world.clipIds();
    expect(world.run()).toMatchObject({ phase: 'checking', filing: { beingRead: 1 } });
    expect(reads[reads.length - 1].id).toBe(id);
  });

  it('goes away with its climber after a restart', async () => {
    const { world } = await filedUnread();
    world.relaunch();
    await world.setLowPower(false);
    await world.pipeline.resume();
    await settle();
    vi.spyOn(world.archive, 'current').mockReturnValue(false);
    await world.tell('library');
    await reads[0].answer({});
    expect(reads).toHaveLength(1);
  });

  it.each(['answered', 'deleted', 'taken back'])('leaves one alone that was %s since', async (what) => {
    const { world, ids } = await filedUnread();
    if (what === 'answered') {
      await world.archive.update(ids[0], { outcome: 'send' });
    } else if (what === 'deleted') {
      await removeConfirmed(
        world.archive,
        await planRemoval(world.archive, await world.archive.catalog.byIds([ids[0]])),
      );
    } else {
      await world.pipeline.undo(ids[0]);
    }
    await settle();
    await world.setLowPower(false);
    // One that is back in review is read there.
    expect(reads.map(({ id }) => id)).toEqual([what === 'taken back' ? ids[0] : ids[1]]);
  });
});

it('reads a video from their photos too, after it left the review', async () => {
  const world = await anIPhone();
  const answers: ((reading: EndingReading) => void)[] = [];
  phoneStorage.now = {
    ...phoneStorage.now,
    reviewOpenEnding: () => new Promise((resolve) => answers.push(resolve)),
  };
  library.open.mockImplementation(() => ({
    opened: Promise.resolve({ uri: 'file:///photos/one', durationMs: 12_000, isCopy: false }),
    onProgress: () => {},
    release: () => {},
  }));
  world.app.ticks = [tick()];
  await world.setLowPower(true);
  await world.pipeline.start(linking(['one']));
  await settle();
  expect(world.saved()).toHaveLength(1);
  await world.setLowPower(false);
  expect(world.checks()).toEqual(['reading']);
  answers[0](LIKE_A_SEND);
  await settle();
  expect(world.checks()).toEqual(['checked']);
  expect(await doubts(world)).toEqual([true]);
});

describe('a video that nobody was going to read', () => {
  it('is not held when the climber takes back an answer after the run ended', async () => {
    const world = await anIPhone();
    world.app.ticks = [tick()];
    // They say what it was and leave it for later while the run matches, so there is nothing left to read.
    world.readTicks.mockImplementationOnce(async () => {
      await world.archive.updateReview(world.clipIds(), { outcome: 'try' });
      world.pipeline.setPass({ ...newPass, leftOut: new Set(world.clipIds()) });
      return [tick()];
    });
    await world.bringIn(1);
    expect(reads).toEqual([]);
    expect(world.run()?.phase).toBe('needs-look');
    expect(savedIds(world)).toEqual([]);
    const [id] = world.clipIds();
    await world.archive.updateReview([id], { outcome: null });
    world.pipeline.setPass(newPass);
    await settle();
    expect(savedIds(world)).toEqual([id]);
    // It gets its turn all the same.
    expect(world.checks()).toEqual(['reading']);
    await reads[0].answer({});
    expect(world.run()).toMatchObject({ phase: 'ready', filing: { autoFiled: 1, needsLook: 0 } });
  });

  /** The archive can't be read just when the check begins. */
  async function failingAtStart(times: number) {
    const world = await anIPhone();
    world.app.ticks = [tick()];
    let left = times;
    world.readTicks.mockImplementationOnce(async () => {
      vi.spyOn(world.archive.catalog, 'byIds').mockImplementation(async () => {
        left -= 1;
        if (left >= 0) {
          throw new Error('locked');
        }
        return [];
      });
      return [tick()];
    });
    await world.bringIn(1);
    return world;
  }

  it('is read first when the check could begin at the second try', async () => {
    const world = await failingAtStart(1);
    expect(world.run()).toMatchObject({ phase: 'checking', filing: { autoFiled: 0, beingRead: 1 } });
    await reads[0].answer({});
    expect(world.run()).toMatchObject({ phase: 'ready', filing: { autoFiled: 1 } });
  });

  it('is read after it was filed when the check could not begin at all', async () => {
    const world = await failingAtStart(2);
    expect(world.run()).toMatchObject({ phase: 'ready', filing: { autoFiled: 1, beingRead: 0 } });
    await reads[0].answer(LIKE_A_SEND);
    expect(await doubts(world)).toEqual([true]);
    expect(world.run()).toMatchObject({ phase: 'ready', filing: { needsLook: 1 } });
  });
});

describe('a check that the climber stopped', () => {
  /** The first is read and filed, the others are filed as they are. */
  async function stopped(count: number) {
    const world = await anIPhone();
    world.app.ticks = [tick()];
    await world.bringIn(count);
    await reads[0].answer({});
    world.scan().stop();
    await settle();
    expect(savedIds(world)).toHaveLength(count);
    expect(world.run()?.phase).toBe('ready');
    return world;
  }

  it.each(['done', 'not done'])('stays stopped after a restart of an import that was %s', async (what) => {
    const world = await stopped(3);
    if (what === 'not done') {
      await world.pipeline.undo(world.clipIds()[0]);
      await settle();
      expect(world.storedRuns()).toMatchObject([{ phase: 'needs-look' }]);
    }
    world.relaunch();
    await world.pipeline.resume();
    await settle();
    await world.go('background');
    await world.go('active');
    await world.setLowPower(true);
    await world.setLowPower(false);
    await world.tell('library');
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(reads).toEqual([]);
    expect(world.run()?.phase).toBe(what === 'done' ? undefined : 'needs-look');
  });

  it('goes on after a tap, also after a restart', async () => {
    const world = await stopped(3);
    void world.scan().start('import');
    await settle();
    expect(reads).toHaveLength(3);
    expect(world.run()?.phase).toBe('ready');
    world.relaunch();
    await world.pipeline.resume();
    await settle();
    expect(reads).toHaveLength(1);
  });
});
