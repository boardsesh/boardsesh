import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { here } from '../../__tests__/linked-archive';
import { linked } from '../../__tests__/linked-phone';
import type { NoLinkReason } from '../../../../../modules/video-intake/src/library-contract';
import { stopImport } from '../../import-job';
import type { Intake } from '../../import-job-state';
import { linkPicked } from '../../link-picked';
import { sessionItCameFrom } from '../../review-session';
import { pushBridge } from '../bridge';
import { matchRetryMs } from '../match-run';
import type { PipelineOpening } from '../state';
import { aPhone, bridge, copies, filmed, linking, lookAtFile, minute, settle, tick } from './pipeline-phone';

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

/** The real `linkPicked`, on a phone that links none of them. */
const refusing =
  (reason: NoLinkReason, count: number, { land, sizeOf = () => 100, ...over }: Refusal = {}) =>
  async (opening: PipelineOpening) => {
    opening.onPicked(count);
    const indexes = Array.from({ length: count }, (_, index) => index);
    const { toCopy, causes, landed, repeats, copyReason } = await linkPicked({
      links: { take: async () => indexes.map((index) => ({ index, reason })) },
      job: 'job',
      indexes,
      sizeOf,
      ask: opening.ask,
      wanted: opening.wanted,
      giveAccess: async () => {},
    });
    const items = toCopy.map((_, place) => ({ bytes: sizeOf(), cause: causes?.[place], assetId: `asset-${place}` }));
    const files = copies(toCopy.length, { items, copyReason, linked: { landed, repeats }, ...over });
    land?.(files);
    return files.intake;
  };
type Refusal = Partial<Intake> & {
  land?: (files: ReturnType<typeof copies>) => void;
  sizeOf?: () => number | undefined;
};

describe('questions', () => {
  it.each([
    ['access', 3],
    ['room', 2],
    // Few enough for `linkPicked` to copy without asking.
    ['unsupported', 4],
    ['cloud', 50],
  ] as const)('copies what gives no link (%s, %i) by itself, and counts why once it is in', async (reason, count) => {
    const world = await aPhone();
    let files: ReturnType<typeof copies> | undefined;
    await world.pipeline.start(refusing(reason, count, { land: (made) => (files = made) }));
    await settle();
    expect(world.run()).toMatchObject({ phase: 'copying', copies: {}, questions: [] });
    await files?.land(0);
    expect(world.run()?.copies).toEqual({ [reason]: 1 });
    await files?.fail(1, 'offline');
    expect(world.run()?.copies).toEqual({ [reason]: 1 });
    expect(world.storedVideos()[0]).toMatchObject({ state: 'landed', cause: reason });
  });

  describe('when more than 50 can only be copied', () => {
    it.each([
      ['unsupported', 100, 5100],
      ['room', 100, 5100],
      // What an iPhone says about them.
      ['unsupported', undefined, null],
    ] as const)('copies none before they say so (%s)', async (reason, size, bytes) => {
      const world = await aPhone();
      let files: ReturnType<typeof copies> | undefined;
      const load = vi.fn((): Promise<never> => new Promise(() => {}));
      await world.pipeline.start(refusing(reason, 51, { sizeOf: () => size, load, land: (made) => (files = made) }));
      await settle();
      expect(world.run()).toMatchObject({
        phase: 'waiting',
        waitingFor: 'answer',
        questions: [{ about: 'copies', count: 51, bytes }],
      });
      expect(load).not.toHaveBeenCalled();
      expect(files?.intake.release).not.toHaveBeenCalled();
      void world.pipeline.answer({ about: 'copies', answer: 'copy' });
      await settle();
      expect(world.run()).toMatchObject({
        phase: 'copying',
        questions: [],
        progress: { copying: { done: 0, total: 51 } },
      });
      expect(load).toHaveBeenCalled();
    });

    it('takes in what is linked meanwhile, and leaves the others out when they say so', async () => {
      const world = await aPhone();
      world.app.ticks = [tick()];
      const { intake } = copies(51, { items: Array.from({ length: 51 }, () => ({ cause: 'unsupported' as const })) });
      await world.pipeline.start(linking(['one'], { rest: intake }));
      await settle();
      expect(world.run()).toMatchObject({ phase: 'waiting', questions: [{ about: 'copies', count: 51 }] });
      expect(world.run()?.match?.sure.size).toBe(1);
      await world.pipeline.answer({ about: 'copies', answer: 'leave' });
      expect(world.run()).toMatchObject({ phase: 'needs-look', questions: [], copies: {} });
      expect(world.states()?.filter((state) => state === 'left-out')).toHaveLength(51);
      // Remembered as their own call, which is not a video that failed to come in.
      expect(world.storedVideos().filter(({ provenance }) => provenance === 'user')).toHaveLength(51);
      expect(intake.release).toHaveBeenCalledOnce();
    });

    it('offers access instead of the copies they said no to', async () => {
      const world = await aPhone();
      await world.pipeline.start(refusing('access', 60));
      await settle();
      await world.pipeline.answer({ about: 'copies', answer: 'leave' });
      expect(world.run()?.questions).toEqual([{ about: 'photos-access', count: 60 }]);
      await world.pipeline.answer({ about: 'photos-access', answer: 'leave' });
      expect(world.run()).toMatchObject({ phase: 'failed', questions: [] });
      expect(world.run()?.videos.every(({ provenance }) => provenance === 'user')).toBe(true);
    });

    it('gives the pick back when the run is stopped before an answer', async () => {
      const world = await aPhone();
      let files: ReturnType<typeof copies> | undefined;
      await world.pipeline.start(refusing('unsupported', 51, { land: (made) => (files = made) }));
      await settle();
      world.pipeline.stop();
      expect(world.run()?.phase).toBe('stopped');
      expect(files?.intake.release).toHaveBeenCalledOnce();
    });

    it('asks again after a restart, and copies none by itself', async () => {
      const world = await aPhone();
      await world.pipeline.start(refusing('unsupported', 51));
      await settle();
      const again = copies(51);
      const reopen = vi.fn(async () => again.intake);
      world.restart({ reopen });
      await world.pipeline.resume();
      await settle();
      expect(world.run()?.questions).toMatchObject([{ about: 'copies', count: 51 }]);
      expect(reopen).not.toHaveBeenCalled();
      void world.pipeline.answer({ about: 'copies', answer: 'copy' });
      await settle();
      await again.land(0);
      expect(world.run()).toMatchObject({ phase: 'copying', copies: { unsupported: 1 } });
    });
  });

  it('says that nothing came in when there is no room for copies', async () => {
    const world = await aPhone();
    world.app.room = 100;
    await world.pipeline.start(refusing('room', 2));
    await settle();
    expect(world.run()).toMatchObject({ phase: 'failed', questions: [], copies: {} });
    expect(world.states()).toEqual(['left-out', 'left-out']);
    // Nobody chose that: there was no room.
    expect(world.run()?.videos.map(({ provenance }) => provenance)).toEqual([null, null]);
  });

  it('asks for access instead when there is no room, and takes in what it is given', async () => {
    const given = linked('given', {}, filmed);
    const giveAccess = async () => {
      here(given);
      return [given];
    };
    const world = await aPhone({ giveAccess });
    world.app.room = 100;
    const session = { id: 'evening', startedAt: null, endedAt: null };
    await world.pipeline.start(refusing('access', 2), { session });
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
    expect(sessionItCameFrom(world.run()?.videos[0].clipId ?? '')).toBe('evening');
    // It is asked again after a restart, unless they gave access to everything meanwhile.
    world.restart({ access: async () => 'all' });
    await world.pipeline.resume();
    await settle();
    expect(world.run()?.questions).toEqual([]);
    world.db.prepare("UPDATE import_runs SET phase='waiting'").run();
    world.restart({ access: async () => 'limited' });
    await world.pipeline.resume();
    await settle();
    expect(world.run()).toMatchObject({ phase: 'waiting', questions: [{ about: 'photos-access', count: 1 }] });
    void world.pipeline.answer({ about: 'photos-access', answer: 'leave' });
    await settle();
    expect(world.run()).toMatchObject({ phase: 'needs-look', questions: [] });
    // They said no, also for the next start.
    world.restart({ access: async () => 'limited' });
    await world.pipeline.resume();
    await settle();
    expect(world.run()?.questions).toEqual([]);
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
    pushBridge(null);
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

  it('is not sure while the server fails, also with a logbook on the phone', async () => {
    const world = await aPhone();
    world.app.ticks = [tick()];
    pushBridge(bridge(world.archive, { readFeedPages: () => Promise.reject(new Error('502')) }));
    await world.pipeline.start(linking(['one']));
    await settle();
    await everyRetry();
    expect(world.run()).toMatchObject({ phase: 'waiting', waitingFor: 'logbook', isOffline: false });
    // Good to show, and nothing more.
    expect([world.run()?.match?.matches.size, world.run()?.match?.sure.size]).toEqual([1, 0]);
  });

  it('shows what the phone found offline, and is sure once it is back online', async () => {
    const world = await aPhone();
    world.app.ticks = [tick()];
    world.app.isOffline = true;
    await world.pipeline.start(linking(['one']));
    await settle();
    expect(world.run()).toMatchObject({ phase: 'waiting', waitingFor: 'logbook', isOffline: true, isReduced: false });
    expect(world.run()?.match?.matches.size).toBe(1);
    expect([world.run()?.match?.sure.size, world.run()?.match?.needLook.size]).toEqual([0, 1]);
    world.app.isOffline = false;
    await world.tell('network');
    expect(world.run()).toMatchObject({ phase: 'ready', isOffline: false });
    expect(world.run()?.match?.sure.size).toBe(1);
  });

  it('matches again when the signal came back while it was matching', async () => {
    const world = await aPhone();
    world.app.isOffline = true;
    world.readTicks.mockImplementationOnce(async () => {
      world.app.isOffline = false;
      void world.tell('network');
      return [tick()];
    });
    world.app.ticks = [tick()];
    await world.pipeline.start(linking(['one']));
    await settle();
    expect(world.run()).toMatchObject({ phase: 'ready', isOffline: false });
  });
});

describe('without the React side', () => {
  it('only shows what the phone found, and is sure once the providers are there', async () => {
    const world = await aPhone();
    pushBridge(null);
    world.app.ticks = [tick()];
    await world.pipeline.start(linking(['one']));
    await settle();
    expect(world.run()).toMatchObject({ phase: 'waiting', waitingFor: 'logbook', isReduced: true });
    expect([world.run()?.match?.matches.size, world.run()?.match?.sure.size]).toEqual([1, 0]);
    pushBridge(bridge(world.archive));
    await settle();
    expect(world.run()).toMatchObject({ phase: 'ready', isReduced: false });
    expect(world.run()?.match?.sure.size).toBe(1);
  });

  it('never matches with a log that is being deleted', async () => {
    const world = await aPhone();
    pushBridge(null);
    world.app.ticks = [tick()];
    await world.pipeline.start(linking(['one']));
    await settle();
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
    expect(world.run()).toMatchObject({ isReduced: true, match: { matches: { size: 1 } } });
  });
});
