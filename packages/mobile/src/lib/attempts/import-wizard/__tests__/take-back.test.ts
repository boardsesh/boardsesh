import { afterEach, beforeEach, expect, it, vi } from 'vitest';
// First, because it mocks what the others load.
import { anIPhone, closeCheckPhone, openCheckPhone, reads } from '../../import-pipeline/__tests__/check-phone';
import { linking, lookAtFile, settle, tall, tick } from '../../import-pipeline/__tests__/pipeline-phone';
import type { ReviewClip, ReviewSave } from '../../review';

// One answer taken back, on a real library and with a real run.

const app = vi.hoisted(() => ({ pipeline: null as unknown, posting: new Set<string>() }));
vi.mock('react-native', async () => ({
  AppState: (await import('../../import-pipeline/__tests__/app-state')).appState,
}));
vi.mock('../../../share-video/look-at-video', () => ({ lookAtVideo: (uri: string) => lookAtFile(uri) }));
vi.mock('../../../video-post/video-posts', () => ({ videoPosts: { isPosting: (id: string) => app.posting.has(id) } }));
vi.mock('../../import-pipeline/pipeline', () => ({
  importPipeline: new Proxy({}, { get: (_, name) => Reflect.get(app.pipeline as object, name) }),
}));

import { fileHere, takeBackAnswer, type FiledHere } from '../take-back';

beforeEach(() => {
  app.posting.clear();
  openCheckPhone();
});
afterEach(closeCheckPhone);

/** A video that nothing explains, checked and in review. */
async function waiting({ isLinked = false } = {}) {
  const world = await anIPhone();
  app.pipeline = world.pipeline;
  if (isLinked) {
    await world.pipeline.start(linking(['one']));
    await settle();
  } else {
    await world.bringIn(1);
    await reads[0].answer({});
  }
  const [clip] = await world.archive.reviewClips();
  return { world, clip };
}
const inReview = async ({ archive }: { archive: { reviewClips: () => Promise<ReviewClip[]> } }) =>
  (await archive.reviewClips()).map(({ id, project, outcome, isPutBack }) => ({ id, project, outcome, isPutBack }));
const asBefore = ({ id, project, outcome, isPutBack }: ReviewClip) => ({ id, project, outcome, isPutBack });

it('takes the climb of an answer off again when nothing was filed yet', async () => {
  const { world, clip } = await waiting();
  await world.archive.updateReview([clip.id], { project: tall });
  await settle();
  expect(await takeBackAnswer(world.archive, [clip], new Map())).toEqual([]);
  expect(await inReview(world)).toEqual([asBefore(clip)]);
});

it('brings back what the run filed by it, and the run does not file it again', async () => {
  const { world, clip } = await waiting();
  await world.archive.updateReview([clip.id], { project: tall, outcome: 'send' });
  await settle();
  expect(world.saved()).toMatchObject([{ id: clip.id, outcome: 'send' }]);
  expect(await takeBackAnswer(world.archive, [clip], new Map())).toEqual([]);
  await settle();
  await world.tell('library');
  expect([world.saved(), await inReview(world)]).toEqual([[], [asBefore(clip)]]);
  expect(world.run()).toMatchObject({ phase: 'needs-look' });
});

it('leaves a video to the climber that they took back on Done before they took back the answer', async () => {
  const world = await anIPhone();
  app.pipeline = world.pipeline;
  await world.bringIn(2);
  await reads[0].answer({});
  await reads[1].answer({});
  const clips = await world.archive.reviewClips();
  const [first, second] = clips;
  // One answer gives both their climb, and the log of the second one settles that.
  await world.archive.updateReview([first.id, second.id], { project: tall });
  world.app.ticks = [tick({ climbedAt: new Date(second.filmedMs!).toISOString() })];
  await world.archive.updateReview([second.id], { outcome: 'send' });
  await settle();
  expect(world.saved()).toMatchObject([{ id: second.id }]);
  expect(await world.pipeline.undo(second.id)).toEqual({ isUndone: true });
  await settle();
  expect(await takeBackAnswer(world.archive, clips, new Map())).toEqual([]);
  expect(await inReview(world)).toEqual([asBefore(first), { ...asBefore(second), isPutBack: true }]);
  // The next answer is about the first one. Nothing files the second one with it.
  await world.archive.updateReview([first.id], { project: tall, outcome: 'try' });
  await settle();
  await world.tell('library');
  expect(world.saved().map(({ id }) => id)).toEqual([first.id]);
  expect(await inReview(world)).toMatchObject([{ id: second.id, isPutBack: true }]);
});

it('brings back what the screen filed by itself, and says why one stays', async () => {
  const { world, clip } = await waiting();
  world.pipeline.stop();
  await settle();
  const file = async () => {
    const filed: FiledHere = new Map();
    await fileHere(world.archive, new Map([[clip.id, { project: tall, outcome: 'try' } as ReviewSave]]), filed);
    expect(world.saved()).toMatchObject([{ id: clip.id, climbUuid: 'tall', outcome: 'try' }]);
    return filed;
  };
  const filed = await file();
  app.posting.add(clip.id);
  expect(await takeBackAnswer(world.archive, [clip], filed)).toEqual([{ id: clip.id, reason: 'posting' }]);
  expect(world.saved()).toHaveLength(1);
  app.posting.clear();
  expect(await takeBackAnswer(world.archive, [clip], filed)).toEqual([]);
  expect([world.saved(), await inReview(world)]).toEqual([[], [asBefore(clip)]]);
  // The same question can be answered again.
  const again = await file();
  await world.archive.update(clip.id, { outcome: 'send' });
  expect(await takeBackAnswer(world.archive, [clip], again)).toEqual([{ id: clip.id, reason: 'edited' }]);
});

it('files all of a video when Photos can not say that the cut still fits', async () => {
  const { world, clip } = await waiting({ isLinked: true });
  world.pipeline.stop();
  await settle();
  const trim = { startMs: 1000, endMs: 5000, coverMs: 1000 };
  // Another version than the one that was read.
  const save = { project: tall, outcome: 'try', trim, trimRevision: -1 } as ReviewSave;
  await fileHere(world.archive, new Map([[clip.id, save]]), new Map());
  expect(world.saved()).toMatchObject([{ id: clip.id, startMs: 0, endMs: clip.durationMs }]);
});
