import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EndingReading } from '../../../../../modules/attempt-storage/src';
// First, because it mocks what the others load.
import { anIPhone, closeCheckPhone, openCheckPhone, reads } from './check-phone';
import { scanRun } from '../../scan-run';
import type { ReviewClip } from '../../review';
import { fileVideo } from '../filings';
import { filmed, linking, lookAtFile, settle, tall, tick } from './pipeline-phone';

// Filing without a tap on an iPhone, where a check of how the videos end can speak against the logbook.

vi.mock('react-native', async () => ({ AppState: (await import('./app-state')).appState }));
vi.mock('../../../share-video/look-at-video', () => ({ lookAtVideo: (uri: string) => lookAtFile(uri) }));

/** Contradicts a logged attempt. */
const LIKE_A_SEND: EndingReading = { anchorMs: 8000, rank: 0.95 };
const UNREADABLE: EndingReading = { unreadable: 1 };

beforeEach(openCheckPhone);
afterEach(closeCheckPhone);

type World = Awaited<ReturnType<typeof anIPhone>>;
const savedIds = (world: World) => world.saved().map(({ id }) => id);
const inReview = async (world: World) => (await world.archive.reviewClips()).map(({ id }) => id);

/** Two takes of one attempt log, so both are sure by the logbook alone. */
async function twoTries({ isLow = false } = {}) {
  const world = await anIPhone();
  world.app.ticks = [tick()];
  await world.setLowPower(isLow);
  await world.bringIn(2);
  return { world, ids: world.clipIds() };
}

describe('a sure video that the check still has to read', () => {
  it('is filed after its own reading, and not before', async () => {
    const { world, ids } = await twoTries();
    expect(world.checks()).toEqual(['reading', 'waiting']);
    expect(world.run()).toMatchObject({ phase: 'checking', filing: { autoFiled: 0, beingRead: 2 } });
    await world.tell('library');
    await world.tell('network');
    expect(savedIds(world)).toEqual([]);
    await reads[0].answer({});
    expect(savedIds(world)).toEqual([ids[0]]);
    expect(world.run()).toMatchObject({ phase: 'checking', filing: { autoFiled: 1, beingRead: 1 } });
    // It still counts as checked, here and on the system's card.
    expect([world.checks(), world.run()?.progress.checking]).toEqual([['checked', 'reading'], { done: 1, total: 2 }]);
    expect(scanRun.now()).toMatchObject({ checked: 1, total: 2 });
    await reads[1].answer({});
    expect(savedIds(world)).toEqual(ids);
    expect(world.run()).toMatchObject({ phase: 'ready', filing: { autoFiled: 2, beingRead: 0, needsLook: 0 } });
  });

  it('is not filed when the reading speaks against the logbook', async () => {
    const { world, ids } = await twoTries();
    await reads[0].answer(LIKE_A_SEND);
    await reads[1].answer({});
    expect([savedIds(world), await inReview(world)]).toEqual([[ids[1]], [ids[0]]]);
    expect(world.run()).toMatchObject({
      phase: 'needs-look',
      match: { needLook: new Set([ids[0]]) },
      check: { withdrawn: new Set([ids[0]]) },
      filing: { autoFiled: 1, needsLook: 1 },
    });
  });

  it('goes by what its log was changed to while the check ran', async () => {
    const { world, ids } = await twoTries();
    // One of the two is the send now, and nobody said which.
    world.app.ticks = [tick({ status: 'send' })];
    await reads[0].answer({});
    await reads[1].answer({});
    expect([savedIds(world), await inReview(world)]).toEqual([[], ids]);
    expect(world.run()).toMatchObject({ phase: 'needs-look', filing: { needsLook: 2 } });
  });

  it('waits on while the app is away', async () => {
    const { world, ids } = await twoTries();
    await world.go('background');
    expect([savedIds(world), world.check()?.hold]).toEqual([[], 'away']);
    await world.go('active');
    await reads.at(-1)?.answer({});
    await reads.at(-1)?.answer({});
    expect(savedIds(world)).toEqual(ids);
  });
});

describe('nobody waits for a reading that does not come', () => {
  it('in Low Power Mode', async () => {
    const { world, ids } = await twoTries({ isLow: true });
    expect(reads).toEqual([]);
    expect(savedIds(world)).toEqual(ids);
    expect(world.run()).toMatchObject({ phase: 'ready', filing: { autoFiled: 2, beingRead: 0 } });
  });

  it('after the climber stopped the check', async () => {
    const { world, ids } = await twoTries();
    world.scan().stop();
    await settle();
    // The one that was being read is let go of too.
    expect(savedIds(world)).toEqual(ids);
    expect(world.run()?.phase).toBe('ready');
  });

  it('of a video that could not be read. A send still has to be looked at before it is posted', async () => {
    const world = await anIPhone();
    world.app.ticks = [tick({ status: 'send' })];
    await world.bringIn(1);
    expect(savedIds(world)).toEqual([]);
    await reads[0].answer(UNREADABLE);
    expect(world.saved()).toMatchObject([{ outcome: 'send', filedBy: { label: 'auto' } }]);
    expect(world.run()).toMatchObject({ phase: 'ready', check: { withdrawn: new Set() } });
    expect((await world.catalog.byIds(world.clipIds()))[0].checkFinishBeforePost).toBe(true);
  });
});

/** Filed before any check read it, while the review still has it on screen and reads it there. */
async function filedThenRead() {
  const world = await anIPhone();
  world.app.ticks = [tick()];
  world.app.isOffline = true;
  await world.setLowPower(true);
  await world.bringIn(1);
  const [id] = world.clipIds();
  const clips = await world.archive.reviewClips();
  world.app.isOffline = false;
  await world.tell('network');
  expect(savedIds(world)).toEqual([id]);
  world.scan().look(world.archive, { clips });
  void world.scan().start('review');
  await settle();
  return { world, id };
}

describe('a reading that comes in after it was filed', () => {
  it('leaves the video and its label, says so, and counts it with what needs a look', async () => {
    const { world, id } = await filedThenRead();
    expect(await world.pipeline.filedForYou()).toMatchObject([{ id, doubt: false, doubtReason: null }]);
    await reads[0].answer(LIKE_A_SEND);
    expect(world.saved()).toMatchObject([{ id, outcome: 'try', filedBy: { label: 'log' } }]);
    expect(await world.pipeline.filedForYou()).toMatchObject([
      { id, doubt: true, doubtReason: { key: 'bulk.possibleSend' }, refusal: null },
    ]);
    // The import was done, and stays so.
    expect(world.run()).toMatchObject({ phase: 'ready', filing: { autoFiled: 1, needsLook: 1 } });
    // Their word settles it.
    await world.archive.update(id, { outcome: 'try' });
    await settle();
    expect(world.run()).toMatchObject({ phase: 'ready', filing: { needsLook: 0 } });
    expect(await world.pipeline.filedForYou()).toMatchObject([{ doubt: false, doubtReason: null }]);
  });

  it('is still doubted after a restart, until they say what it shows', async () => {
    const { world, id } = await filedThenRead();
    await reads[0].answer(LIKE_A_SEND);
    world.relaunch();
    expect(await world.pipeline.resume()).toBe('nothing');
    await settle();
    expect(world.run()).toBeNull();
    expect(await world.pipeline.filedForYou()).toMatchObject([{ doubt: true }]);
    await world.archive.update(id, { outcome: 'try' });
    await settle();
    expect(await world.pipeline.filedForYou()).toMatchObject([{ doubt: false, doubtReason: null }]);
  });

  it.each([
    ['agrees', {}],
    ['fails', UNREADABLE],
  ])('changes nothing when it %s', async (_, reading) => {
    const { world } = await filedThenRead();
    await reads[0].answer(reading);
    expect(await world.pipeline.filedForYou()).toMatchObject([{ doubt: false }]);
    expect(world.run()).toMatchObject({ phase: 'ready', filing: { needsLook: 0 } });
  });
});

it('brings what was read back with Undo, so nothing is read twice', async () => {
  const { world, ids } = await twoTries();
  await reads[0].answer({ anchorMs: 8000, rank: 0.1 });
  await reads[1].answer({});
  const readings = () =>
    world.db.prepare('SELECT id,reading FROM review_endings').all() as { id: string; reading: string }[];
  // Filing drops it.
  expect(readings()).toEqual([]);
  expect(await world.pipeline.undo(ids[0])).toEqual({ isUndone: true });
  await settle();
  expect(readings()).toMatchObject([{ id: ids[0], reading: expect.stringContaining('checked') }]);
  world.relaunch();
  await world.pipeline.resume();
  await settle();
  expect(world.checks()[0]).toBe('checked');
  expect(reads).toEqual([]);
});

it('is not filed by what was found before it was edited in Photos', async () => {
  const world = await anIPhone();
  await world.pipeline.start(linking(['one']));
  await settle();
  const file = async (clip: ReviewClip) => {
    const save = { project: { ...tall, tickUuid: 'tick' }, outcome: 'try' as const };
    const video = { clip, save, by: { climb: 'log', label: 'log' } as const, loggedAt: filmed };
    return fileVideo(world.archive, world.run()?.id ?? '', video, () => true);
  };
  const [before] = await world.archive.reviewClips();
  // The same length, so only its source tells.
  await world.catalog.db.runAsync(
    "UPDATE sources SET version=json_set(version,'$.edited',json('true'),'$.editedAtMs',1)",
    [],
  );
  await expect(file(before)).rejects.toThrow();
  expect(world.saved()).toEqual([]);
  const [now] = await world.archive.reviewClips();
  expect(now).toEqual({ ...before, sourceRevision: now.sourceRevision, version: now.version });
  expect(await file(now)).toBe(true);
});
