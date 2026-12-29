import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { here } from '../../__tests__/linked-archive';
import { linked } from '../../__tests__/linked-phone';
import { stopImport } from '../../import-job';
import { linkPicked } from '../../link-picked';
import { pushBridge, type PipelineBridge } from '../bridge';
import { matchRetryMs } from '../match-run';
import type { PipelineOpening } from '../state';
import { aPhone, copies, filmed, linking, minute, settle, tick } from './pipeline-phone';

vi.mock('react-native', () => ({
  AppState: { currentState: 'active', addEventListener: () => ({ remove: () => {} }) },
}));
vi.mock('../../../share-video/look-at-video', () => ({ lookAtVideo: async () => 'empty' }));

beforeEach(() => {
  vi.useFakeTimers({ now: filmed + 60 * minute });
});
afterEach(() => {
  stopImport();
  pushBridge(null);
  vi.useRealTimers();
});

/** The real `linkPicked`, on a phone that links none of them. */
const refusing = (reason: 'access' | 'room' | 'unsupported', count: number) => async (opening: PipelineOpening) => {
  opening.onPicked(count);
  const indexes = Array.from({ length: count }, (_, index) => index);
  const { toCopy, landed, repeats, copyReason } = await linkPicked({
    links: { take: async () => indexes.map((index) => ({ index, reason })) },
    job: 'job',
    indexes,
    sizeOf: () => 100,
    ask: opening.ask,
    wanted: opening.wanted,
    giveAccess: async () => {},
  });
  return { ...copies(toCopy.length).intake, copyReason, linked: { landed, repeats } };
};

describe('questions', () => {
  it.each([
    ['access', 3, { access: 3 }],
    ['room', 2, { room: 2 }],
    // Few enough for `linkPicked` to copy without asking.
    ['unsupported', 4, { unsupported: 4 }],
    ['unsupported', 60, { unsupported: 60 }],
  ] as const)('copies what gives no link (%s, %i) by itself, and counts why', async (reason, count, counted) => {
    const world = await aPhone();
    await world.pipeline.start(refusing(reason, count));
    await settle();
    expect(world.run()).toMatchObject({ phase: 'copying', copies: counted, questions: [] });
    expect(JSON.parse(String(world.storedRuns()[0].copies))).toEqual(counted);
  });

  it('says that nothing came in when there is no room for copies', async () => {
    const world = await aPhone();
    world.app.room = 100;
    await world.pipeline.start(refusing('room', 2));
    await settle();
    expect(world.run()).toMatchObject({ phase: 'failed', questions: [], copies: {} });
    expect(world.states()).toEqual(['left-out', 'left-out']);
  });

  it('asks for access instead when there is no room, and takes in what it is given', async () => {
    const given = linked('given', {}, filmed);
    const giveAccess = async () => {
      here(given);
      return [given];
    };
    const world = await aPhone({ giveAccess });
    world.app.room = 100;
    await world.pipeline.start(refusing('access', 2));
    await settle();
    expect(world.run()).toMatchObject({
      phase: 'waiting',
      waitingFor: 'answer',
      questions: [{ about: 'photos-access', count: 2 }],
    });
    void world.pipeline.answer({ about: 'photos-access', answer: 'give-access' });
    await settle();
    expect(world.run()).toMatchObject({ phase: 'waiting', questions: [{ about: 'photos-access', count: 1 }] });
    expect(world.states()).toEqual(['landed', 'left-out']);
    void world.pipeline.answer({ about: 'photos-access', answer: 'leave' });
    await settle();
    expect(world.run()).toMatchObject({ phase: 'needs-look', questions: [] });
  });

  it('matches while videos wait for Wi-Fi, and fetches them once mobile data is fine', async () => {
    const world = await aPhone();
    world.app.ticks = [tick()];
    world.app.network = 'data';
    await world.pipeline.start(linking(['one', 'two'], { onLinked: ([id]) => world.app.onlyInCloud.add(id) }));
    await settle();
    expect(world.run()).toMatchObject({
      phase: 'waiting',
      waitingFor: 'answer',
      questions: [{ about: 'mobile-data', count: 1 }],
    });
    expect(world.run()?.match?.sure.size).toBe(2);
    void world.pipeline.answer({ about: 'mobile-data', answer: 'use-data' });
    await settle();
    expect(world.run()).toMatchObject({ phase: 'fetching-cloud', questions: [] });
    world.bring([...world.app.onlyInCloud][0]);
    await settle();
    expect(world.run()).toMatchObject({ phase: 'ready', progress: { 'fetching-cloud': { done: 1, total: 1 } } });
  });

  it('is done without them when they would rather wait for Wi-Fi', async () => {
    const world = await aPhone();
    world.app.ticks = [tick()];
    world.app.network = 'data';
    await world.pipeline.start(linking(['one'], { onLinked: ([id]) => world.app.onlyInCloud.add(id) }));
    await settle();
    void world.pipeline.answer({ about: 'mobile-data', answer: 'wait' });
    await settle();
    expect(world.run()).toMatchObject({ phase: 'ready', questions: [] });
  });
});

const bridge = (archive: PipelineBridge['archive'], over: Partial<PipelineBridge> = {}): PipelineBridge => ({
  archive,
  deletedTicks: new Set(),
  readFeedPages: async () => [{ userAscentsFeed: { hasMore: false, items: [] } }],
  readSessionLogNames: async () => [],
  readKnownLogNames: () => undefined,
  wall: null,
  ...over,
});
const everyRetry = async () => {
  await vi.advanceTimersByTimeAsync(matchRetryMs.reduce((sum, delay) => sum + delay, 0));
  await settle();
};

describe('a logbook that is not known', () => {
  it('is read again, and nothing is sure before that', async () => {
    const world = await aPhone();
    world.app.ticks = [tick()];
    world.readTicks.mockRejectedValueOnce(new Error('locked'));
    await world.pipeline.start(linking(['one']));
    await settle();
    expect(world.run()).toMatchObject({ phase: 'matching', match: null });
    await vi.advanceTimersByTimeAsync(matchRetryMs[0]);
    await settle();
    expect(world.run()?.phase).toBe('ready');
  });

  it('waits on a phone without a logbook until the providers can ask the server', async () => {
    const world = await aPhone();
    world.app.ticks = null;
    await world.pipeline.start(linking(['one']));
    await settle();
    await everyRetry();
    expect(world.run()).toMatchObject({ phase: 'waiting', waitingFor: 'logbook', match: { isLogbookKnown: false } });
    const readFeedPages = async () => [{ userAscentsFeed: { hasMore: false, items: [tick()] } }];
    pushBridge(bridge(world.archive, { readFeedPages }));
    await settle();
    expect(world.run()?.phase).toBe('ready');
  });

  it('is not sure while the server fails, also with a logbook on the phone, which is enough offline', async () => {
    const world = await aPhone();
    world.app.ticks = [tick()];
    pushBridge(bridge(world.archive, { readFeedPages: () => Promise.reject(new Error('502')) }));
    await world.pipeline.start(linking(['one']));
    await settle();
    await everyRetry();
    expect(world.run()).toMatchObject({ phase: 'waiting', waitingFor: 'logbook' });
    // Good to show, and nothing more.
    expect([world.run()?.match?.matches.size, world.run()?.match?.sure.size]).toEqual([1, 0]);
    world.app.isOffline = true;
    await world.tell('network');
    expect(world.run()?.phase).toBe('ready');
  });
});

describe('without the React side', () => {
  it('matches with the phone alone, and again once the providers are there', async () => {
    const world = await aPhone();
    world.app.ticks = [tick()];
    await world.pipeline.start(linking(['one']));
    await settle();
    expect(world.run()?.phase).toBe('ready');
    pushBridge(bridge(world.archive, { deletedTicks: new Set(['tick']) }));
    await settle();
    expect(world.run()?.phase).toBe('needs-look');
  });

  it('never matches with what another login pushed', async () => {
    const world = await aPhone();
    const other = await aPhone();
    world.app.ticks = [tick()];
    pushBridge(bridge(other.archive, { deletedTicks: new Set(['tick']) }));
    await world.pipeline.start(linking(['one']));
    await settle();
    expect(world.run()?.phase).toBe('ready');
  });
});
