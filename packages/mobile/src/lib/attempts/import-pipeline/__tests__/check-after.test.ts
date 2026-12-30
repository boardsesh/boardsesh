import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EndingReading } from '../../../../../modules/attempt-storage/src';
// First, because it mocks what the others load.
import { anIPhone, closeCheckPhone, openCheckPhone, reads } from './check-phone';
import { copies, filmed, lookAtFile, minute, picks, settle, tick } from './pipeline-phone';
import { VISION_TRIES } from '../../scan-loop';
import { needPhone } from '../../scan-rests';
import { scanRun } from '../../scan-run';
import { REST_AFTER_MS } from '../../scan-waits';
import { tapCountsMs } from '../run-record';
import { checkAgainMs } from '../send-check';

// The check of an import next to everything else: a run that ended, Vision, the review's own check, another run.

vi.mock('react-native', async () => ({ AppState: (await import('./app-state')).appState }));
vi.mock('../../../share-video/look-at-video', () => ({ lookAtVideo: (uri: string) => lookAtFile(uri) }));

/** Contradicts a logged attempt. */
const LIKE_A_SEND: EndingReading = { anchorMs: 8000, rank: 0.95 };
const VISION_STOPPED = { unavailable: 1 } as EndingReading;

beforeEach(openCheckPhone);
afterEach(closeCheckPhone);

type World = Awaited<ReturnType<typeof anIPhone>>;
/** What an open review does. */
const review = async (world: World) =>
  world
    .scan()
    .look(world.archive, { clips: await world.archive.reviewClips(), outcomes: world.run()?.match?.outcomes });

describe('a run that ended', () => {
  it('takes back what was sure, and files it once they answered', async () => {
    const world = await anIPhone();
    world.app.ticks = [tick()];
    await world.bringIn(2);
    const [first, second] = world.clipIds();
    expect(world.run()).toMatchObject({ phase: 'checking', check: { withdrawn: new Set() } });
    expect(world.run()?.match?.sure).toEqual(new Set([first, second]));
    const told: unknown[] = [];
    world.pipeline.subscribe(() => told.push(world.run()?.check?.withdrawn.size));
    await reads[0].answer(LIKE_A_SEND);
    await reads[1].answer({});
    expect(world.saved().map(({ id }) => id)).toEqual([second]);
    expect(told).toContain(1);
    expect(world.run()).toMatchObject({
      phase: 'needs-look',
      match: { sure: new Set([second]), needLook: new Set([first]) },
      check: { withdrawn: new Set([first]) },
    });
    expect(world.storedRuns()).toMatchObject([{ phase: 'needs-look' }]);
    // Their answer settles it.
    await world.archive.updateReview([first], { outcome: 'try' });
    await world.tell('library');
    expect(world.run()).toMatchObject({ phase: 'ready', check: { withdrawn: new Set() } });
    expect(world.saved()).toMatchObject([{ id: first, outcome: 'try', filedBy: { label: 'user' } }, { id: second }]);
  });

  it('hears what Find the sends in the review finds after Low Power Mode kept it from checking', async () => {
    const world = await anIPhone();
    // Not sure yet, so it stays in review.
    world.app.ticks = [tick()];
    world.app.isOffline = true;
    await world.setLowPower(true);
    await world.bringIn(1);
    expect(world.run()).toMatchObject({ phase: 'waiting', check: { hold: 'low-power' } });
    await review(world);
    void world.scan().start('review');
    await settle();
    world.app.isOffline = false;
    await world.tell('network');
    expect(world.saved()).toEqual([]);
    await reads[0].answer(LIKE_A_SEND);
    expect(world.saved()).toEqual([]);
    expect(world.run()).toMatchObject({
      phase: 'needs-look',
      check: { hold: null, withdrawn: new Set(world.clipIds()) },
      progress: { checking: { done: 1, total: 1 } },
    });
  });

  it('hears nothing any more once it was stopped', async () => {
    const world = await anIPhone();
    await world.bringIn(1);
    world.pipeline.stop();
    await review(world);
    void world.scan().start('review');
    await settle();
    await reads[1].answer(LIKE_A_SEND);
    expect(world.run()).toMatchObject({ phase: 'stopped', check: null });
  });
});

describe('when Vision stops', () => {
  it('waits longer each time, then leaves that video alone and reads the others', async () => {
    const world = await anIPhone();
    world.app.ticks = [tick()];
    await world.bringIn(2);
    const [first, second] = world.clipIds();
    await reads[0].answer(VISION_STOPPED);
    expect(world.check()?.hold).toBe('busy');
    await vi.advanceTimersByTimeAsync(checkAgainMs);
    expect(reads).toHaveLength(2);
    await reads[1].answer(VISION_STOPPED);
    await vi.advanceTimersByTimeAsync(checkAgainMs);
    expect(reads).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(checkAgainMs);
    expect(reads).toHaveLength(VISION_TRIES);
    await reads[2].answer(VISION_STOPPED);
    // The next one doesn't wait for it.
    expect(reads.map(({ id }) => id)).toEqual([first, first, first, second]);
    expect(world.checks()).toEqual(['skipped', 'reading']);
    expect(world.scan().state().readings.get(first)).toMatchObject({ state: 'skipped', issue: 'unknown' });
    await reads[3].answer({});
    // As if nothing had checked the first one.
    expect(world.run()).toMatchObject({ phase: 'ready', match: { sure: new Set([first, second]) } });
    expect(world.saved().map(({ id }) => id)).toEqual([first, second]);
    await vi.advanceTimersByTimeAsync(10 * checkAgainMs);
    expect(reads).toHaveLength(4);
  });
});

describe('beside the check of the review', () => {
  it('goes on when the climber stops that one', async () => {
    const world = await anIPhone();
    await world.go('background');
    await world.bringIn(1);
    expect(world.check()?.hold).toBe('away');
    await review(world);
    // In front, and the import has not heard it yet.
    world.app.isInFront = true;
    const { appState } = await import('./app-state');
    appState.currentState = 'active';
    void world.scan().start('review');
    await settle();
    world.scan().stop();
    await settle();
    expect(world.run()?.phase).toBe('checking');
    expect(world.scan().state()).toMatchObject({ isRunning: true, run: { asker: 'import' } });
  });

  it('leaves the row of a check that they stopped there', async () => {
    const world = await anIPhone();
    // This one is only in the review by now.
    await world.bringIn(1);
    world.pipeline.stop();
    await review(world);
    void world.scan().start('review');
    await settle();
    world.scan().stop();
    const stopped = world.scan().state().run?.id;
    const { intake, land } = copies(1);
    await world.pipeline.start(picks(intake));
    await world.go('background');
    await land(0, { filmedMs: filmed + 20 * minute });
    expect(world.check()?.hold).toBe('away');
    expect(world.scan().state().run).toMatchObject({ id: stopped, asker: 'review', status: 'stopped' });
  });
});

it('brings no videos of a run that is over', async () => {
  const world = await anIPhone();
  await world.bringIn(1);
  let bring = () => {};
  const held = new Promise<void>((resolve) => {
    bring = resolve;
  });
  const reviewClips = world.archive.reviewClips.bind(world.archive);
  vi.spyOn(world.archive, 'reviewClips').mockImplementationOnce(async () => {
    const clips = await reviewClips();
    await held;
    return clips;
  });
  await world.tell('library');
  world.pipeline.stop();
  bring();
  await settle();
  expect(world.scan().importView().targets).toEqual([]);
});

it('says after a restart why nothing is read, when the import was done and has no run', async () => {
  const world = await anIPhone();
  world.app.ticks = [tick()];
  await world.setLowPower(true);
  await world.bringIn(2);
  expect(world.run()?.phase).toBe('ready');
  world.relaunch();
  expect(world.pipeline.checkHold()).toBeNull();
  const heard = vi.fn();
  world.pipeline.subscribe(heard);
  await world.pipeline.resume();
  await settle();
  expect(world.run()).toBeNull();
  expect(world.pipeline.checkHold()).toBe('low-power');
  expect(heard).toHaveBeenCalled();
  await world.setLowPower(false);
  expect(reads).toHaveLength(1);
  expect(world.pipeline.checkHold()).toBeNull();
});

describe('the card of iOS', () => {
  it('is not asked for when the pick was too long ago', async () => {
    const world = await anIPhone();
    const { intake, land } = copies(1);
    await world.pipeline.start(picks(intake));
    await vi.advanceTimersByTimeAsync(tapCountsMs + 1);
    await land(0);
    expect(world.checks()).toEqual(['reading']);
    expect(scanRun.now()).toMatchObject({ isByItself: true });
  });

  it('is not asked for after Low Power Mode, which came between the pick and the check', async () => {
    const world = await anIPhone();
    await world.setLowPower(true);
    await world.bringIn(1);
    await vi.advanceTimersByTimeAsync(tapCountsMs + 1);
    await world.setLowPower(false);
    expect(world.checks()).toEqual(['reading']);
    expect(scanRun.now()).toMatchObject({ isByItself: true });
  });

  it('goes by the run that was picked, not by one that a new pick covered', async () => {
    const world = await anIPhone();
    await world.setLowPower(true);
    await world.bringIn(1, filmed + minute);
    expect(await world.pipeline.start(async () => null)).toBe('dismissed');
    await world.setLowPower(false);
    expect(scanRun.now()).toMatchObject({ isByItself: true });
  });
});

describe('after it made room for something else', () => {
  it('does not go on after the camera in Low Power Mode, and does once that is off', async () => {
    const world = await anIPhone();
    await world.bringIn(1);
    const closeCamera = needPhone();
    await settle();
    expect(world.check()?.hold).toBe('busy');
    await world.setLowPower(true);
    closeCamera();
    await vi.advanceTimersByTimeAsync(REST_AFTER_MS);
    expect(reads).toHaveLength(1);
    expect(world.run()).toMatchObject({ phase: 'needs-look', check: { hold: 'low-power' } });
    await world.setLowPower(false);
    await vi.advanceTimersByTimeAsync(checkAgainMs);
    expect(reads).toHaveLength(2);
  });

  it('does not go on in Low Power Mode when the run had ended and Try again was reading', async () => {
    const world = await anIPhone();
    await world.bringIn(1);
    world.scan().stop();
    await settle();
    void world.scan().start('import');
    await settle();
    const closeCamera = needPhone();
    await world.setLowPower(true);
    closeCamera();
    await vi.advanceTimersByTimeAsync(REST_AFTER_MS);
    expect(reads).toHaveLength(2);
    // Without it the same check goes on.
    await world.setLowPower(false);
    needPhone()();
    await vi.advanceTimersByTimeAsync(REST_AFTER_MS);
    void world.scan().start('import');
    await settle();
    needPhone()();
    await vi.advanceTimersByTimeAsync(REST_AFTER_MS);
    expect(world.scan().state().isRunning).toBe(true);
  });

  it('does not go on in Low Power Mode when the review closes its player', async () => {
    const world = await anIPhone();
    await world.bringIn(1);
    const detach = world.scan().guard(() => true);
    world.scan().setAside();
    await world.setLowPower(true);
    detach();
    await settle();
    expect(reads).toHaveLength(1);
    expect(world.check()?.hold).toBe('low-power');
  });

  it('stays stopped when the climber stopped it while the review had the player open', async () => {
    const world = await anIPhone();
    await world.bringIn(1);
    const detach = world.scan().guard(() => true);
    world.scan().setAside();
    world.scan().stop();
    // Gone from the list of tasks too.
    world.scan().clearRun();
    detach();
    await settle();
    expect(reads).toHaveLength(1);
  });
});

describe('a pause in the list of tasks', () => {
  it('holds until they go on there, also when the app comes back or the review closes', async () => {
    const world = await anIPhone();
    await world.bringIn(2);
    const detach = world.scan().guard(() => false);
    world.scan().setAside({ isPause: true });
    expect(world.check()?.hold).toBe('paused');
    detach();
    await world.go('background');
    await world.go('active');
    await world.tell('library');
    await vi.advanceTimersByTimeAsync(10 * checkAgainMs);
    expect(reads).toHaveLength(1);
    expect(world.run()).toMatchObject({ phase: 'checking', check: { hold: 'paused' } });
    void world.scan().start('import');
    await settle();
    expect(world.checks()).toEqual(['reading', 'waiting']);
    // A pause of long ago holds nothing any more.
    await world.go('background');
    await world.go('active');
    expect(reads).toHaveLength(3);
    expect(world.scan().state().isRunning).toBe(true);
  });
});
