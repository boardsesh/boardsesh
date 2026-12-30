import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { aPhone, filmed, linking, minute, settle, tick } from './pipeline-phone';
import { planRemoval, removeConfirmed } from '../../cleanup';
import { stopImport } from '../../import-job';
import { sessionItCameFrom } from '../../review-session';
import type { AttemptProject } from '../../types';
import { pushBridge } from '../bridge';
import { undoableMs } from '../filings';
import { dropOldRuns, dropRuns } from '../journal';
import { loginMark } from '../login-mark';

vi.mock('react-native', () => ({
  AppState: { currentState: 'active', addEventListener: () => ({ remove: () => {} }) },
}));

beforeEach(() => {
  vi.useFakeTimers({ now: filmed + 60 * minute });
});
afterEach(() => {
  stopImport();
  pushBridge(null);
  vi.useRealTimers();
});

type World = Awaited<ReturnType<typeof aPhone>>;
const onTall: AttemptProject = {
  boardName: 'kilter',
  climbUuid: 'tall',
  climbName: 'Tall Order',
  layoutId: 8,
  angle: 40,
  isMirror: false,
  sessionId: null,
  tickUuid: 'tick',
};
/** Without the counter that only tells one look at a file from the next. */
const inReview = async (world: World) =>
  (await world.archive.reviewClips()).map(({ sourceRevision: _sourceRevision, ...clip }) => clip);
const reviewed = async (world: World) => (await world.archive.reviewClips()).map(({ id }) => id);

/** Two takes of one attempt log, and how they were in review before they were filed. */
async function filedTwo() {
  const world = await aPhone();
  world.app.ticks = [tick()];
  world.app.isOffline = true;
  await world.pipeline.start(linking(['one', 'two']));
  await settle();
  const before = await inReview(world);
  world.app.isOffline = false;
  await world.tell('network');
  expect(world.saved()).toHaveLength(2);
  return { world, before, ids: before.map(({ id }) => id) };
}
/** Whatever used to make the engine look again. */
async function everythingMoves(world: World) {
  for (const what of ['library', 'network', 'front'] as const) {
    await world.tell(what);
  }
}

describe('what was filed for them', () => {
  it('is listed with the reason, in the order it was filmed', async () => {
    const { world, ids } = await filedTwo();
    const listed = {
      filedAt: filmed + 60 * minute,
      project: { climbUuid: 'tall', climbName: 'Tall Order', angle: 40, tickUuid: 'tick' },
      outcome: 'try',
      by: { climb: 'log', label: 'log' },
      reason: { key: 'bulk.logged', times: { time: filmed + minute } },
      refusal: null,
    };
    expect(await world.pipeline.filedForYou()).toMatchObject(ids.map((id) => ({ ...listed, id })));
  });

  it('can be taken back after the flag went off', async () => {
    const { world, ids } = await filedTwo();
    world.restart({ isOn: () => false });
    expect((await world.pipeline.filedForYou()).map(({ id }) => id)).toEqual(ids);
    expect(await world.pipeline.undo(ids[0])).toEqual({ isUndone: true });
    expect(await world.pipeline.undoAll()).toEqual({ undone: [ids[1]], refused: [] });
    expect([await reviewed(world), world.saved()]).toEqual([ids, []]);
    vi.setSystemTime(Date.now() + undoableMs + 1);
    expect(await world.pipeline.filedForYou()).toEqual([]);
  });
});

describe('undo', () => {
  it('puts one back exactly as it was, asks about it, and leaves the other', async () => {
    const { world, before, ids } = await filedTwo();
    expect(await world.pipeline.undo(ids[0])).toEqual({ isUndone: true });
    await settle();
    expect(await inReview(world)).toEqual([{ ...before[0], isPutBack: true }]);
    expect(world.saved().map(({ id }) => id)).toEqual([ids[1]]);
    expect((await world.pipeline.filedForYou()).map(({ id }) => id)).toEqual([ids[1]]);
    expect(world.run()).toMatchObject({
      phase: 'needs-look',
      filing: { autoFiled: 1, undone: 1, needsLook: 1 },
      videos: [{ provenance: null }, { provenance: 'log' }],
    });
    expect([...(world.run()?.match?.needLook ?? [])]).toEqual([ids[0]]);
    expect(await world.pipeline.undo(ids[0])).toEqual({ isUndone: false, reason: 'not-filed' });
  });

  it('takes all of them back', async () => {
    const { world, before, ids } = await filedTwo();
    expect(await world.pipeline.undoAll()).toEqual({ undone: ids, refused: [] });
    await settle();
    expect(await inReview(world)).toEqual(before.map((clip) => ({ ...clip, isPutBack: true })));
    expect([world.saved(), await world.pipeline.filedForYou()]).toEqual([[], []]);
    expect(world.run()).toMatchObject({ phase: 'needs-look', filing: { autoFiled: 0, undone: 2, needsLook: 2 } });
  });

  it('works after a restart, when the import was done, and brings the questions back', async () => {
    const { world, ids } = await filedTwo();
    expect(world.storedRuns()).toMatchObject([{ phase: 'ready' }]);
    world.restart();
    expect(await world.pipeline.resume()).toBe('nothing');
    expect(await world.pipeline.filedForYou()).toHaveLength(2);
    expect(await world.pipeline.undo(ids[1])).toEqual({ isUndone: true });
    await settle();
    expect(world.run()).toMatchObject({ phase: 'needs-look', filing: { autoFiled: 1, undone: 1, needsLook: 1 } });
    expect([await reviewed(world), world.saved().map(({ id }) => id)]).toEqual([[ids[1]], [ids[0]]]);
  });

  it('knows the session again that an undated video was imported from', async () => {
    const world = await aPhone();
    const session = { id: 'evening', startedAt: null, endedAt: null };
    const preset = { climb: onTall, outcome: 'try' } as const;
    await world.pipeline.start(linking(['one']), { session, preset });
    await settle();
    const [{ id }] = world.saved();
    expect(await world.pipeline.undo(id)).toEqual({ isUndone: true });
    expect(sessionItCameFrom(id)).toBe('evening');
  });

  it('never files it again by itself, in this import, after a restart or in a later one', async () => {
    const { world, ids } = await filedTwo();
    await world.pipeline.undo(ids[0]);
    await settle();
    await everythingMoves(world);
    expect(await reviewed(world)).toEqual([ids[0]]);
    world.restart();
    await world.pipeline.resume();
    await settle();
    await everythingMoves(world);
    expect(await reviewed(world)).toEqual([ids[0]]);
    await world.pipeline.start(linking(['three'], { filmedAt: [0.5] }));
    await settle();
    await everythingMoves(world);
    expect(await reviewed(world)).toEqual([ids[0]]);
    expect(world.saved()).toHaveLength(2);
    // The new import took the place of the one that filed it.
    expect(await world.pipeline.undo(ids[1])).toEqual({ isUndone: false, reason: 'not-filed' });
  });

  it('files it again once they answered', async () => {
    const { world, ids } = await filedTwo();
    await world.pipeline.undo(ids[0]);
    await world.archive.updateReview([ids[0]], { project: onTall });
    await settle();
    expect(await reviewed(world)).toEqual([ids[0]]);
    await world.archive.updateReview([ids[0]], { outcome: 'send' });
    await settle();
    expect(world.saved()[0]).toMatchObject({ outcome: 'send', filedBy: { climb: 'user', label: 'user' } });
    expect((await world.pipeline.filedForYou()).map(({ id }) => id)).toEqual([ids[1]]);
    expect(world.run()).toMatchObject({ phase: 'ready', filing: { autoFiled: 1, undone: 0, needsLook: 0 } });
  });
});

describe('undo says no', () => {
  it('to one that was posted, and takes back the others', async () => {
    const { world, ids } = await filedTwo();
    await world.archive.update(ids[0], { postId: 'post' });
    expect(await world.pipeline.filedForYou()).toMatchObject([{ refusal: 'posted' }, { refusal: null }]);
    expect(await world.pipeline.undo(ids[0])).toEqual({ isUndone: false, reason: 'posted' });
    expect(await world.pipeline.undoAll()).toEqual({
      undone: [ids[1]],
      refused: [{ id: ids[0], reason: 'posted' }],
    });
    expect(world.saved()).toMatchObject([{ id: ids[0], postId: 'post' }]);
  });

  it('to one that was edited since', async () => {
    const { world, ids } = await filedTwo();
    await world.archive.update(ids[0], { startMs: 1000, coverMs: 1000 });
    expect(await world.pipeline.undo(ids[0])).toEqual({ isUndone: false, reason: 'edited' });
    expect(world.saved()).toHaveLength(2);
  });

  it('to one with a post that is made ready, for as long as that takes', async () => {
    const { world, ids } = await filedTwo();
    world.app.posting.add(ids[0]);
    expect(await world.pipeline.filedForYou()).toMatchObject([{ refusal: 'posting' }, { refusal: null }]);
    expect(await world.pipeline.undo(ids[0])).toEqual({ isUndone: false, reason: 'posting' });
    expect(world.saved()).toHaveLength(2);
    world.app.posting.clear();
    expect(await world.pipeline.undo(ids[0])).toEqual({ isUndone: true });
  });

  it('to one that is in a personal storage that is not connected', async () => {
    const { world, ids } = await filedTwo();
    world.db.prepare("UPDATE clips SET digest='abc' WHERE id=?").run(ids[0]);
    expect((await world.pipeline.filedForYou())[0].refusal).toBe('stored');
    expect(await world.pipeline.undo(ids[0])).toEqual({ isUndone: false, reason: 'stored' });
  });

  it('to one that was deleted, which is not listed either', async () => {
    const { world, ids } = await filedTwo();
    await removeConfirmed(world.archive, await planRemoval(world.archive, await world.catalog.byIds([ids[0]])));
    expect((await world.pipeline.filedForYou()).map(({ id }) => id)).toEqual([ids[1]]);
    expect(await world.pipeline.undo(ids[0])).toEqual({ isUndone: false, reason: 'deleted' });
  });

  it('after a week, and forgets how when the library opens again', async () => {
    const { world, ids } = await filedTwo();
    vi.setSystemTime(Date.now() + undoableMs + 1);
    expect(await world.pipeline.filedForYou()).toEqual([]);
    expect(await world.pipeline.undo(ids[0])).toEqual({ isUndone: false, reason: 'not-filed' });
    expect(world.storedFilings()).toHaveLength(2);
    await dropOldRuns(world.archive);
    expect(world.storedFilings()).toEqual([]);
  });

  it('when the write fails, and then nothing has changed', async () => {
    const { world, ids } = await filedTwo();
    const { db } = world.catalog;
    const run = db.runAsync.bind(db);
    const broken = vi
      .spyOn(db, 'runAsync')
      .mockImplementation((sql, params) =>
        sql.startsWith('UPDATE import_filings') ? Promise.reject(new Error('locked')) : run(sql, params),
      );
    expect(await world.pipeline.undo(ids[0])).toEqual({ isUndone: false, reason: 'failed' });
    broken.mockRestore();
    expect([world.saved().length, await reviewed(world)]).toEqual([2, []]);
  });
});

describe('another account', () => {
  it('leaves nothing of what was filed behind', async () => {
    const { world, ids } = await filedTwo();
    loginMark.forget();
    // Not even when it could not be deleted.
    expect(await world.pipeline.filedForYou()).toEqual([]);
    expect(await world.pipeline.undo(ids[0])).toEqual({ isUndone: false, reason: 'not-filed' });
    await dropRuns(world.archive);
    expect([world.storedRuns(), world.storedFilings()]).toEqual([[], []]);
  });
});
