import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { aPhone, copies, filmed, linking, lookAtFile, minute, settle, tall as project } from './pipeline-phone';
import { newPass } from '../../check-questions/queue';
import { stopImport } from '../../import-job';

vi.mock('react-native', () => ({
  AppState: { currentState: 'active', addEventListener: () => ({ remove: () => {} }) },
}));
vi.mock('../../../share-video/look-at-video', () => ({ lookAtVideo: (uri: string) => lookAtFile(uri) }));

beforeEach(() => {
  vi.useFakeTimers({ now: filmed + 60 * minute });
});
afterEach(() => {
  stopImport();
  vi.useRealTimers();
});

type World = Awaited<ReturnType<typeof aPhone>>;
/** The app hears of the change, and so does the run. */
async function changed(world: World) {
  await world.tell('library');
  await settle();
}
const landedOf = (world: World) => world.run()!.videos.flatMap(({ clipId }) => clipId ?? []);
const file = (world: World, ids: string[]) =>
  world.archive.finishReview(ids, new Map(ids.map((id) => [id, { project, outcome: 'try' as const }])));

/** Three videos and no log about any of them. */
async function threeToLookAt() {
  const world = await aPhone();
  await world.pipeline.start(linking(['one', 'two', 'three']));
  await settle();
  expect(world.run()?.phase).toBe('needs-look');
  expect(world.run()?.match?.needLook.size).toBe(3);
  return world;
}

it('counts down while it waits for an answer about the import itself, and goes on waiting', async () => {
  const world = await aPhone();
  // So many copies are only made after a yes.
  const { intake } = copies(51, { items: Array.from({ length: 51 }, () => ({ cause: 'unsupported' as const })) });
  await world.pipeline.start(linking(['one', 'two'], { rest: intake }));
  await settle();
  expect(world.run()).toMatchObject({ phase: 'waiting', waitingFor: 'answer' });
  const [first, second] = landedOf(world);
  await file(world, [first]);
  await changed(world);
  expect([...world.run()!.match!.needLook]).toEqual([second]);
  await file(world, [second]);
  await changed(world);
  expect(world.run()).toMatchObject({ phase: 'waiting', waitingFor: 'answer' });
  expect(world.run()?.match?.needLook.size).toBe(0);
});

it('has the answers so far, also after a restart', async () => {
  const world = await threeToLookAt();
  const [skipped, leftOut] = landedOf(world);
  world.pipeline.setPass({ ...newPass, skipped: new Set([skipped]), leftOut: new Set([leftOut]) });
  await settle();
  world.restart();
  expect(world.pipeline.pass()).toBeNull();
  await world.pipeline.resume();
  await settle();
  expect(world.pipeline.pass()).toMatchObject({ skipped: new Set([skipped]), leftOut: new Set([leftOut]) });
});
