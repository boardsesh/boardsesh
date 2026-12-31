import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  aPhone,
  filmed,
  linking,
  minute,
  settle,
  tall,
  tick,
} from '../../../lib/attempts/import-pipeline/__tests__/pipeline-phone';
import { files } from '../../../lib/attempts/__tests__/linked-archive';
import { pushBridge } from '../../../lib/attempts/import-pipeline/bridge';
import { stopImport } from '../../../lib/attempts/import-job';

// The end of an import on the real pipeline and the real database, before and after the app starts again.

// The database needs the environment of Node, where a hook has no page to render in.
await vi.hoisted(async () => {
  // @ts-expect-error It comes without types.
  const { JSDOM } = await import('jsdom');
  const { window } = new JSDOM();
  Object.assign(globalThis, { window, document: window.document, IS_REACT_ACT_ENVIRONMENT: true });
});
const app = vi.hoisted(() => ({ pipeline: null as unknown }));
vi.mock('react-native', () => ({
  AppState: { currentState: 'active', addEventListener: () => ({ remove: () => {} }) },
  Platform: { OS: 'ios', select: (options: { default?: unknown }) => options.default },
}));
vi.mock('react-i18next', () => {
  const words = { t: (key: string) => key };
  return { useTranslation: () => words };
});
vi.mock('../../../lib/attempts/import-pipeline/pipeline', () => ({
  importPipeline: {
    filedForYou: () => (app.pipeline as { filedForYou: () => Promise<unknown> }).filedForYou(),
  },
}));
vi.mock('../../../lib/announce-queued', () => ({ announceQueued: vi.fn() }));
vi.mock('../../../lib/track-video-import', () => ({ trackVideoImport: vi.fn() }));
vi.mock('../../../lib/video-edit/exporter', () => ({ canDrawOnVideo: () => true }));
vi.mock('../../../lib/long-tasks/hooks', () => ({ useTaskActions: () => ({}) }));
vi.mock('../../../lib/video-post/climb-video-requests', () => ({}));
vi.mock('../../../lib/climb-videos/ask-own-post', () => ({ askOwnPost: vi.fn() }));
vi.mock('../../../lib/video-post/send-batch', () => ({
  eligibleSend: ({ outcome }: { outcome: string }) => outcome === 'send',
}));
vi.mock('../../../providers/dialog-provider', () => ({ useChoose: vi.fn(), useConfirm: vi.fn() }));
vi.mock('../../attempts/attempt-view', () => ({ playedFrom: vi.fn() }));
vi.mock('../../attempts/open-attempts', () => ({ openAllVideos: vi.fn(), openAttempts: vi.fn() }));
vi.mock('../../attempts/use-log-saved', () => ({
  useLogSaved: () => ({ piles: [], waiting: new Set(), log: vi.fn(), sheet: null }),
}));
vi.mock('../../video-player/own-videos', () => ({ fixedVideos: vi.fn() }));
vi.mock('../../video-player/open-video', () => ({ openOwnVideos: vi.fn() }));
vi.mock('../../video-post/open-post-video', () => ({ openPostSends: vi.fn(), openSendsForInstagram: vi.fn() }));
vi.mock('../../video-post/use-can-post-saved', () => ({ useCanPostSaved: () => true }));

import { useDone } from '../use-done';

beforeEach(() => {
  vi.useFakeTimers({ now: filmed + 60 * minute });
});
afterEach(() => {
  stopImport();
  pushBridge(null);
  vi.useRealTimers();
});

type World = Awaited<ReturnType<typeof aPhone>>;
async function lastPage(world: World) {
  app.pipeline = world.pipeline;
  const context = { since: 0 };
  const waiting = await world.archive.reviewClips();
  const { result, unmount } = renderHook(() =>
    useDone({
      archive: world.archive,
      run: world.run(),
      isAboutRun: true,
      waiting,
      settled: [],
      context,
      isShown: true,
      isInFront: true,
      onTakeBack: () => {},
    }),
  );
  await act(settle);
  const { saved, toPost, toLog, tiles } = result.current;
  unmount();
  return { saved, toPost, toLog, tiles: tiles.map(({ clip, filed }) => [clip.outcome, filed !== null]) };
}

it('has a tile for each of three videos, before a restart and after it', async () => {
  const world = await aPhone();
  world.app.ticks = [tick()];
  // The logbook files the first two. The climber says what the third is.
  await world.pipeline.start(linking(['one', 'two', 'three'], { filmedAt: [0, 0.5, 40] }));
  await settle();
  const answered = [...world.run()!.match!.needLook];
  expect(answered).toHaveLength(1);
  await world.archive.finishReview(answered, new Map([[answered[0], { project: tall, outcome: 'send' as const }]]));
  await world.tell('library');
  expect(world.run()?.phase).toBe('ready');
  const page = {
    saved: 3,
    toPost: 1,
    toLog: 0,
    tiles: [
      ['try', true],
      ['try', true],
      ['send', false],
    ],
  };
  expect(await lastPage(world)).toEqual(page);
  world.restart();
  expect(await world.pipeline.resume()).toBe('nothing');
  expect(world.run()).toBeNull();
  expect(await lastPage(world)).toEqual(page);
});

it('keeps the parts of a split video on the page after it was closed, and after a restart', async () => {
  const world = await aPhone();
  await world.pipeline.start(linking(['whole', 'other'], { filmedAt: [0, 40] }));
  await settle();
  const [whole, other] = await world.archive.reviewClips();
  const partOf = async (originalId: string, at: number) => {
    const uri = `cache/${at}`;
    files.set(uri, 1000);
    const source = { uri, durationMs: 4000, width: 720, height: 1280, recordedAt: filmed + at };
    const turn = { originalId, signal: new AbortController().signal, matchesOriginal: async () => true };
    return (await world.archive.importForReview(source, turn)).id;
  };
  const first = await partOf(whole.id, 1000);
  const second = await partOf(whole.id, 9000);
  // Out of a part of it.
  const third = await partOf(second, 12_000);
  const save = { project: tall, outcome: 'send' as const };
  await world.archive.finishReview([first, third], new Map([first, third].map((id) => [id, save])));
  await world.tell('library');
  // The other video, the one that was split and one of its parts still wait.
  expect((await world.archive.reviewClips()).map(({ id }) => id).sort()).toEqual([whole.id, second, other.id].sort());
  const page = {
    saved: 2,
    toPost: 1,
    toLog: 0,
    tiles: [
      ['send', false],
      ['send', false],
    ],
  };
  expect(await lastPage(world)).toEqual(page);
  world.restart();
  await world.pipeline.resume();
  await settle();
  expect(await lastPage(world)).toEqual(page);
  // Once nothing is left of it there is no run, and the journal is all there is.
  await world.archive.finishReview(
    [whole.id, other.id, second],
    new Map([whole.id, other.id, second].map((id) => [id, { project: tall, outcome: 'try' as const }])),
  );
  await world.tell('library');
  world.restart();
  expect(await world.pipeline.resume()).toBe('nothing');
  expect((await lastPage(world)).tiles).toHaveLength(5);
});
