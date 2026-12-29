import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { aPhone, bridge, copies, filmed, linking, lookAtFile, minute, picks, settle, tick } from './pipeline-phone';
import { newPass } from '../../check-questions/queue';
import { stopImport } from '../../import-job';
import type { AttemptProject } from '../../types';
import { pushBridge } from '../bridge';
import { matchRetryMs } from '../match-run';

vi.mock('react-native', () => ({
  AppState: { currentState: 'active', addEventListener: () => ({ remove: () => {} }) },
}));
vi.mock('../../../share-video/look-at-video', () => ({ lookAtVideo: (uri: string) => lookAtFile(uri) }));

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
/** One of the only take of a send log, one of an attempt log, and one that no log is about. */
async function threeKinds(world: World) {
  world.app.ticks = [
    tick({ uuid: 'sent', climbUuid: 'sent', status: 'send' }),
    tick({ uuid: 'tried', climbUuid: 'tried', climbedAt: new Date(filmed + 21 * minute).toISOString() }),
  ];
  await world.pipeline.start(linking(['one', 'two', 'three'], { filmedAt: [0, 20, 55] }));
  await settle();
}
const inReview = async (world: World) => (await world.archive.reviewClips()).map(({ id }) => id);

describe('filing without a tap', () => {
  it('files what is sure once, says who decided, and leaves the rest in review', async () => {
    const world = await aPhone();
    await threeKinds(world);
    expect(world.saved()).toMatchObject([
      { climbUuid: 'sent', tickUuid: 'sent', outcome: 'send', postId: null, filedBy: { climb: 'log', label: 'auto' } },
      { climbUuid: 'tried', tickUuid: 'tried', outcome: 'try', postId: null, filedBy: { climb: 'log', label: 'log' } },
    ]);
    const [, , third] = world.run()?.videos ?? [];
    expect(await inReview(world)).toEqual([third.clipId]);
    expect(world.run()?.videos.map(({ provenance }) => provenance)).toEqual(['auto', 'log', null]);
    expect(world.storedVideos().map(({ provenance }) => provenance)).toEqual(['auto', 'log', null]);
    expect(world.run()).toMatchObject({
      phase: 'needs-look',
      filing: { autoFiled: 2, undone: 0, needsLook: 1, beingRead: 0 },
    });
    // Whatever happens next, they are filed once.
    const before = [world.saved(), world.storedFilings()];
    for (const what of ['library', 'front', 'scan', 'network'] as const) {
      await world.tell(what);
    }
    expect([world.saved(), world.storedFilings()]).toEqual(before);
  });

  it('files the rest after a restart in the middle, without doing one twice', async () => {
    const world = await aPhone();
    world.app.ticks = [tick()];
    const { db } = world.catalog;
    const run = db.runAsync.bind(db);
    let isKilled = false;
    const kill = vi.spyOn(db, 'runAsync').mockImplementation((sql, params) => {
      isKilled ||= sql.includes('INTO import_run_filed') && world.storedFilings().length === 1;
      return isKilled ? Promise.reject(new Error('killed')) : run(sql, params);
    });
    await world.pipeline.start(linking(['one', 'two', 'three']));
    await settle();
    const [first] = world.storedFilings();
    expect(world.saved().map(({ id }) => id)).toEqual([first.id]);
    expect(await inReview(world)).toHaveLength(2);
    kill.mockRestore();
    world.restart();
    vi.setSystemTime(filmed + 90 * minute);
    expect(await world.pipeline.resume()).toBe('resumed');
    await settle();
    expect(world.run()).toMatchObject({ phase: 'ready', filing: { autoFiled: 3, needsLook: 0 } });
    expect(world.saved()).toHaveLength(3);
    expect(world.storedFilings()).toHaveLength(3);
    expect(world.storedFilings()[0]).toEqual(first);
    expect(await inReview(world)).toEqual([]);
  });

  it('files nothing once the import was stopped, or the flag went off', async () => {
    let isOn = true;
    const world = await aPhone({ isOn: () => isOn });
    world.app.ticks = [tick()];
    await world.pipeline.start(linking(['one', 'two'], { onLinked: (ids) => world.app.beingRead.add(ids[1]) }));
    await settle();
    expect(world.saved()).toHaveLength(1);
    world.app.beingRead.clear();
    isOn = false;
    await world.tell('scan');
    expect(world.saved()).toHaveLength(1);
    isOn = true;
    world.pipeline.stop();
    await world.tell('scan');
    expect(world.saved()).toHaveLength(1);
  });
});

describe('a logbook that is not complete', () => {
  const nothingFiled = async (world: World) => {
    expect([world.saved(), world.storedFilings()]).toEqual([[], []]);
    expect(await inReview(world)).toHaveLength(1);
    expect(world.run()).toMatchObject({ phase: 'waiting', filing: { autoFiled: 0, needsLook: 1 } });
  };
  const nowFiled = async (world: World) => {
    await settle();
    expect(world.saved()).toHaveLength(1);
    expect(world.run()).toMatchObject({ phase: 'ready', filing: { autoFiled: 1, needsLook: 0 } });
  };

  it('files nothing without the providers of the app, and does once they are here', async () => {
    const world = await aPhone();
    world.app.ticks = [tick()];
    pushBridge(null);
    await world.pipeline.start(linking(['one']));
    await settle();
    await nothingFiled(world);
    pushBridge(bridge(world.archive));
    await nowFiled(world);
  });

  it('files nothing offline, and does once it is online', async () => {
    const world = await aPhone();
    world.app.ticks = [tick()];
    world.app.isOffline = true;
    await world.pipeline.start(linking(['one']));
    await settle();
    await nothingFiled(world);
    world.app.isOffline = false;
    await world.tell('network');
    await nowFiled(world);
  });

  it('files nothing after a read that failed, and does once it works', async () => {
    const world = await aPhone();
    world.app.ticks = [tick()];
    pushBridge(bridge(world.archive, { readFeedPages: () => Promise.reject(new Error('502')) }));
    await world.pipeline.start(linking(['one']));
    await settle();
    await vi.advanceTimersByTimeAsync(matchRetryMs.reduce((sum, delay) => sum + delay, 0));
    await settle();
    await nothingFiled(world);
    pushBridge(bridge(world.archive));
    await nowFiled(world);
  });
});

describe('a video that the send check is reading', () => {
  it('is passed over on its own, and filed once the check is through', async () => {
    const world = await aPhone();
    world.app.ticks = [tick()];
    let read = '';
    const onLinked = ([id]: string[]) => {
      read = id;
      world.app.beingRead.add(id);
    };
    await world.pipeline.start(linking(['one', 'two'], { onLinked }));
    await settle();
    expect(world.saved().map(({ id }) => id)).not.toContain(read);
    expect([world.saved().length, await inReview(world)]).toEqual([1, [read]]);
    expect(world.run()).toMatchObject({
      phase: 'waiting',
      waitingFor: 'send-check',
      filing: { autoFiled: 1, needsLook: 0, beingRead: 1 },
    });
    world.app.beingRead.clear();
    await world.tell('scan');
    expect(world.saved()).toHaveLength(2);
    expect(world.run()).toMatchObject({ phase: 'ready', filing: { autoFiled: 2, beingRead: 0 } });
  });

  it('is asked about when the check speaks against the log', async () => {
    const world = await aPhone();
    world.app.ticks = [tick()];
    let read = '';
    await world.pipeline.start(
      linking(['one'], {
        onLinked: ([id]) => {
          read = id;
          world.app.beingRead.add(id);
        },
      }),
    );
    await settle();
    world.app.scan = (_clips, defaults) => ({ defaults, hints: new Map([[read, { priority: 'check' }]]) });
    world.app.beingRead.clear();
    await world.tell('scan');
    expect([world.saved(), await inReview(world)]).toEqual([[], [read]]);
    expect(world.run()).toMatchObject({ phase: 'needs-look', filing: { needsLook: 1 } });
  });
});

describe('an answer of the climber', () => {
  /** Two takes of one send log. Nobody said which one is the send. */
  async function twoTakes() {
    const world = await aPhone();
    world.app.ticks = [tick({ status: 'send' })];
    await world.pipeline.start(linking(['one', 'two']));
    await settle();
    expect(world.saved()).toEqual([]);
    const ids = world.run()?.videos.map(({ clipId }) => clipId ?? '') ?? [];
    return { world, ids };
  }

  it('settles the other take of the log, and both are filed', async () => {
    const { world, ids } = await twoTakes();
    await world.archive.updateReview([ids[1]], { project: onTall, outcome: 'send' });
    await settle();
    expect(world.saved()).toMatchObject([
      { id: ids[0], outcome: 'try', filedBy: { climb: 'log', label: 'auto' } },
      { id: ids[1], outcome: 'send', filedBy: { climb: 'user', label: 'user' } },
    ]);
    expect(world.run()).toMatchObject({ phase: 'ready', filing: { autoFiled: 1, needsLook: 0 } });
    // What they answered was not filed for them.
    expect((await world.pipeline.filedForYou()).map(({ id }) => id)).toEqual([ids[0]]);
  });

  it('keeps one in review that they left out of the questions', async () => {
    const { world, ids } = await twoTakes();
    world.pipeline.setPass({ ...newPass, leftOut: new Set([ids[0]]) });
    await world.archive.updateReview([ids[1]], { project: onTall, outcome: 'send' });
    await settle();
    expect(world.saved().map(({ id }) => id)).toEqual([ids[1]]);
    expect(await inReview(world)).toEqual([ids[0]]);
  });
});

describe('two imports of one log', () => {
  const secondImport = async (world: World) => {
    await world.pipeline.start(linking(['earlier'], { filmedAt: [-3] }));
    await settle();
  };

  it('asks about an earlier take when the send was only filed by its time', async () => {
    const world = await aPhone();
    world.app.ticks = [tick({ status: 'send' })];
    await world.pipeline.start(linking(['only']));
    await settle();
    expect(world.saved()).toMatchObject([{ outcome: 'send', filedBy: { label: 'auto' } }]);
    await secondImport(world);
    expect(world.saved()).toHaveLength(1);
    expect(world.run()).toMatchObject({ phase: 'needs-look', filing: { autoFiled: 0, needsLook: 1 } });
    // Their yes to the send is all that was missing.
    await world.archive.update(world.saved()[0].id, { outcome: 'send' });
    await settle();
    expect(world.saved()).toMatchObject([
      { outcome: 'try', filedBy: { climb: 'log', label: 'auto' } },
      { outcome: 'send', filedBy: { climb: 'log', label: 'user' } },
    ]);
  });

  it('files an earlier take when the climber saved the send', async () => {
    const world = await aPhone();
    world.app.ticks = [];
    await world.pipeline.start(linking(['only']));
    await settle();
    const ids = await inReview(world);
    await world.archive.finishReview(ids, new Map([[ids[0], { project: onTall, outcome: 'send' }]]));
    world.app.ticks = [tick({ status: 'send' })];
    await secondImport(world);
    expect(world.saved()).toMatchObject([{ outcome: 'try' }, { outcome: 'send' }]);
    expect(world.run()?.phase).toBe('ready');
  });
});

it('files a copy with its movie where it was', async () => {
  const world = await aPhone();
  world.app.ticks = [tick()];
  const { intake, land } = copies(1);
  await world.pipeline.start(picks(intake));
  await land(0);
  const [{ id }] = world.saved();
  expect(world.archive.movie(id).exists).toBe(true);
  expect(world.run()?.phase).toBe('ready');
});
