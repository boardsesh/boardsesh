import { randomUUID } from 'node:crypto';
import { vi } from 'vitest';
import type { VideoTick } from '../../../../db/queries/video-ticks-local';
import type { VideoIntake } from '../../../../../modules/video-intake/src/contract';
import type { OpenVideo, VideoOpening } from '../../../../../modules/video-intake/src/library-contract';
import { subscribeArchive } from '../../changes';
import { files, here, library, phone } from '../../__tests__/linked-archive';
import { linked } from '../../__tests__/linked-phone';
import type { Archive } from '../../archive';
import { CloudQueue, type CloudNetwork } from '../../cloud-queue';
import type { Intake } from '../../import-job-state';
import { readClip, type AttemptProject } from '../../types';
import { pushBridge, type PipelineBridge } from '../bridge';
import { createImportPipeline } from '../engine';
import type { PipelinePorts } from '../ports';
import type { PipelineOpening } from '../state';

export const minute = 60_000;
export const filmed = Date.parse('2026-06-01T18:00:00Z');

/** What is in a copied file. The tests answer `lookAtVideo` from it. */
type FileContent = 'empty' | { filmedMs: number; seconds?: number };
const contents = new Map<string, FileContent>();
export async function lookAtFile(uri: string) {
  const content = contents.get(uri);
  return typeof content === 'object'
    ? { video: { width: 720, height: 1280, seconds: content.seconds ?? 11 }, filmedMs: content.filmedMs }
    : 'empty';
}

export const tick = (over: Partial<VideoTick> = {}): VideoTick => ({
  uuid: 'tick',
  climbedAt: new Date(filmed + minute).toISOString(),
  climbUuid: 'tall',
  climbName: 'Tall Order',
  boardType: 'kilter',
  layoutId: 8,
  angle: 40,
  isMirror: false,
  sessionId: null,
  status: 'attempt',
  ...over,
});

/** The climb of that log, as it is on a video. */
export const tall: AttemptProject = {
  boardName: 'kilter',
  climbUuid: 'tall',
  climbName: 'Tall Order',
  layoutId: 8,
  angle: 40,
  isMirror: false,
  sessionId: null,
  tickUuid: null,
};

/** What the providers of the app hand over: a server without logs. */
export const bridge = (archive: PipelineBridge['archive'], over: Partial<PipelineBridge> = {}): PipelineBridge => ({
  archive,
  deletedTicks: new Set(),
  readFeedPages: async () => [{ userAscentsFeed: { hasMore: false, items: [] } }],
  readSessionLogNames: async () => [],
  readKnownLogNames: () => undefined,
  wall: null,
  ...over,
});

/** Lets everything happen that needs no time. */
export async function settle() {
  for (let turn = 0; turn < 40; turn += 1) {
    await vi.advanceTimersByTimeAsync(0);
  }
}

/** Files that arrive when the test says so. */
export function copies(count: number, over: Partial<Intake> = {}) {
  type Load = { resolve: (file: { uri: string }) => void; reject: (error: unknown) => void };
  const loads = new Map<number, Load>();
  const intake = {
    items: Array.from({ length: count }, () => ({ bytes: 100 })),
    parallel: 4,
    load: (index: number) => new Promise<{ uri: string }>((resolve, reject) => loads.set(index, { resolve, reject })),
    onProgress: () => () => {},
    discard: (uri: string) => void files.delete(uri),
    release: vi.fn(),
    ...over,
  } satisfies Intake;
  const reject = (index: number, code: string) => loads.get(index)?.reject(Object.assign(new Error('no'), { code }));
  return {
    intake,
    reject,
    land: async (index: number, content: FileContent = { filmedMs: filmed + index * 1000 }) => {
      const uri = `cache/${randomUUID()}`;
      files.set(uri, 1000 + index);
      contents.set(uri, content);
      loads.get(index)?.resolve({ uri });
      await settle();
    },
    fail: async (index: number, code: string) => {
      reject(index, code);
      await settle();
    },
  };
}

/** The phone's module when it is asked for videos by their ids. It still has the ones in `here`. */
export function reopening(here: readonly string[]) {
  const { intake, land, fail } = copies(0);
  const native = {
    reopen: vi.fn(async (assetIds: readonly string[]) => ({
      job: 'again',
      items: assetIds.map((id, index) => (here.includes(id) ? { index } : { index, reason: 'gone' as const })),
    })),
    load: vi.fn(async (_job: string, index: number) => ({ ...(await intake.load(index)), bytes: 100 })),
    release: vi.fn(async (_job: string) => {}),
    cancel: async () => {},
    pick: async () => null,
    pending: async () => null,
    addProgressListener: () => ({ remove: () => {} }),
  } satisfies VideoIntake;
  return { native, land, fail };
}

/** The picker, answered with these. */
export const picks = (intake: Intake) => async (opening: PipelineOpening) => {
  opening.onPicked(intake.items.length);
  return intake;
};

type Linking = {
  rest?: Intake;
  onLinked?: (ids: string[]) => void;
  /** In minutes after the first moment. One second apart without it. */
  filmedAt?: readonly number[];
};
/** The picker, with videos that are linked while it is open. `rest` has to be copied. */
export const linking =
  (names: readonly string[], { rest, onLinked, filmedAt }: Linking = {}) =>
  async ({ archive, onPicked }: PipelineOpening) => {
    const videos = names.map((name, index) =>
      linked(name, {}, filmed + (filmedAt ? filmedAt[index] * minute : index * 1000)),
    );
    here(...videos);
    onPicked(names.length + (rest?.items.length ?? 0));
    library.picked = videos.map((video, index) => ({ index, video }));
    const taken = await archive.links.take('job');
    const landed = taken.flatMap((one) => ('saved' in one && one.saved ? [one.saved.id] : []));
    onLinked?.(landed);
    return { ...(rest ?? copies(0).intake), linked: { landed, repeats: [] } };
  };

/** iCloud, over the real queue. */
function cloudFor(onlyThere: ReadonlySet<string>, network: CloudNetwork) {
  const openings = new Map<string, (video: OpenVideo) => void>();
  const queue = new CloudQueue({
    open: (id): VideoOpening => ({
      opened: new Promise((resolve) => openings.set(id, resolve)),
      onProgress: () => {},
      release: () => {},
    }),
    network: async () => network,
    onDone: () => {},
  });
  queue.setNetwork(network);
  const downloads: ReturnType<PipelinePorts['cloud']> = {
    queue,
    gather: (_scope, ids, mayUseData) =>
      queue.add(
        ids.filter((id) => onlyThere.has(id)),
        { mayUseData },
      ),
    isGathering: () => false,
    subscribe: () => () => {},
    allowData: (_scope, ids) =>
      queue.add(
        ids.filter((id) => queue.current().items.has(id)),
        { mayUseData: true },
      ),
    cancelAll: vi.fn((_scope: string, ids: readonly string[]) => queue.cancel(...ids)),
  };
  const bring = (id: string) => openings.get(id)?.({ uri: id, durationMs: 1, isCopy: false });
  return { downloads, bring };
}

/** An app on a phone, with its providers there. `restart` ends it and starts it again with the same database. */
export async function aPhone(over: Partial<PipelinePorts> = {}) {
  const opened = await phone();
  pushBridge(bridge(opened.archive));
  const app = {
    archive: opened.archive as Archive | null,
    isInFront: true,
    isOffline: false,
    ticks: [] as VideoTick[] | null,
    room: 1e9,
    onlyInCloud: new Set<string>(),
    network: 'free' as CloudNetwork,
    /** Saved videos with a post that is made ready or on its way. */
    posting: new Set<string>(),
  };
  const readTicks = vi.fn(async () => app.ticks);
  const listeners = {
    library: new Set<() => void>(),
    front: new Set<() => void>(),
    network: new Set<() => void>(),
  };
  const listenTo = (those: Set<() => void>) => (listener: () => void) => {
    those.add(listener);
    return () => {
      those.delete(listener);
    };
  };
  let clouds = new WeakMap<Archive, ReturnType<typeof cloudFor>>();
  const cloudOf = (archive: Archive) => {
    const cloud = clouds.get(archive) ?? cloudFor(app.onlyInCloud, app.network);
    clouds.set(archive, cloud);
    return cloud;
  };
  const ports: PipelinePorts = {
    library: () => (app.archive?.current() ? app.archive : null),
    subscribeLibrary: (listener) => {
      const stops = [listenTo(listeners.library)(listener), subscribeArchive(listener)];
      return () => stops.forEach((stop) => stop());
    },
    isInFront: () => app.isInFront,
    subscribeFront: listenTo(listeners.front),
    subscribeNetwork: listenTo(listeners.network),
    newId: randomUUID,
    roomLeft: () => app.room,
    access: async () => 'all',
    giveAccess: null,
    reopen: null,
    releaseJobs: async () => {},
    check: null,
    cloud: (archive) => cloudOf(archive).downloads,
    match: {
      isOffline: () => app.isOffline,
      readLocalTicks: readTicks,
      readSessionLogNames: async () => [],
    },
    isPosting: (id) => app.posting.has(id),
    ...over,
  };
  const rows = (sql: string) =>
    opened.db
      .prepare(sql)
      .all()
      .map((row) => ({ ...row }));
  const world = {
    ...opened,
    app,
    readTicks,
    pipeline: createImportPipeline(ports),
    /** How many listen to changes of the library. */
    listening: () => listeners.library.size,
    cloud: () => cloudOf(world.archive).downloads,
    bring: (id: string) => cloudOf(world.archive).bring(id),
    tell: async (what: keyof typeof listeners) => {
      listeners[what].forEach((listener) => listener());
      await settle();
    },
    run: () => world.pipeline.snapshot(),
    states: () => world.pipeline.snapshot()?.videos.map(({ state }) => state),
    /** Of "Your videos", as they are stored. */
    saved: () =>
      rows('SELECT payload FROM clips')
        .map(({ payload }) => readClip(JSON.parse(String(payload))))
        .sort((left, right) => left.recordedAt - right.recordedAt),
    storedFilings: () => rows('SELECT * FROM import_filings ORDER BY rowid'),
    storedRuns: () => rows('SELECT * FROM import_runs'),
    storedVideos: () => rows('SELECT * FROM import_run_videos ORDER BY place'),
    /** Nothing in memory is left. The database is. */
    restart: (patch: Partial<PipelinePorts> = {}) => {
      Object.values(listeners).forEach((those) => those.clear());
      clouds = new WeakMap();
      // The process that ended writes nothing any more.
      vi.spyOn(world.archive, 'current').mockReturnValue(false);
      world.archive = opened.reopen();
      app.archive = world.archive;
      pushBridge(bridge(world.archive));
      world.pipeline = createImportPipeline({ ...ports, ...patch });
    },
  };
  return world;
}
