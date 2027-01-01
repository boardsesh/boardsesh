import { afterEach, beforeEach, expect, it, vi } from 'vitest';
// First: it stands in for the phone's files, also in `import-job`.
import { aPhone, copies, filmed, lookAtFile, minute, picks, settle, tall, tick } from './pipeline-phone';
import { stopImport } from '../../import-job';
import { RunJournal } from '../journal';

vi.mock('../../discard-cached-video', () => ({ discardCachedVideo: () => {} }));
vi.mock('react-native', () => ({
  Platform: { OS: 'ios' },
  AppState: { currentState: 'active', addEventListener: () => ({ remove: () => {} }) },
}));
vi.mock('../../../share-video/look-at-video', () => ({ lookAtVideo: (uri: string) => lookAtFile(uri) }));
beforeEach(() => {
  vi.useFakeTimers({ now: filmed + 60 * minute });
});
afterEach(() => {
  stopImport();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** What Home sees at every change: whether it is settled, and the run. */
function follow({ pipeline }: Awaited<ReturnType<typeof aPhone>>) {
  const seen: [boolean, string | null][] = [];
  pipeline.subscribe(() => seen.push([pipeline.isResumeSettled(), pipeline.snapshot()?.phase ?? null]));
  return seen;
}
/** An import that is over, or waits for a look. */
async function imported(isMatched: boolean) {
  const world = await aPhone();
  world.app.ticks = isMatched ? [tick()] : [];
  const { intake, land } = copies(1);
  await world.pipeline.start(picks(intake));
  await land(0, { filmedMs: filmed });
  await settle();
  const phase = world.run()?.phase;
  world.restart();
  return { world, phase };
}

it('is settled once it is known that the last import left nothing to do', async () => {
  const { world, phase } = await imported(true);
  expect(phase).toBe('ready');
  const seen = follow(world);
  expect(world.pipeline.isResumeSettled()).toBe(false);
  await world.pipeline.resume();
  expect([world.pipeline.isResumeSettled(), world.run()]).toEqual([true, null]);
  expect(seen.at(-1)).toEqual([true, null]);
});

it('remembers a finished import even when the climber answered every question', async () => {
  const { world } = await imported(false);
  await world.pipeline.resume();
  await settle();
  const [{ id }] = await world.archive.reviewClips();
  await world.archive.finishReview([id], new Map([[id, { project: tall, outcome: 'send' as const }]]));
  await world.tell('library');
  expect(world.run()?.phase).toBe('ready');
  world.restart();
  await world.pipeline.resume();
  expect(await world.pipeline.filedForYou()).toEqual([]);
  expect(world.pipeline.readyImport()).toEqual({ id: world.storedRuns()[0].id, videoIds: [id] });
  vi.spyOn(world.archive, 'current').mockReturnValue(false);
  expect(world.pipeline.readyImport()).toBeNull();
});

it('is never settled without the import that is on its way back', async () => {
  const { world, phase } = await imported(false);
  expect(phase).toBe('needs-look');
  const seen = follow(world);
  await world.pipeline.resume();
  await settle();
  expect(world.run()?.phase).toBe('needs-look');
  expect(seen.filter(([isSettled, run]) => isSettled && run === null)).toEqual([]);
});

it('waits for the app to be in front, and is settled without a journal that can be read', async () => {
  const { world } = await imported(true);
  world.app.isInFront = false;
  expect(await world.pipeline.resume()).toBe('later');
  expect(world.pipeline.isResumeSettled()).toBe(false);
  vi.spyOn(RunJournal.prototype, 'read').mockRejectedValue(new Error('no'));
  world.app.isInFront = true;
  await world.tell('front');
  expect([world.pipeline.isResumeSettled(), world.pipeline.stoppedRun()]).toEqual([true, undefined]);
});

it('reads the journal of whoever signed in while the one of the last account was read', async () => {
  const { world } = await imported(false);
  const mine = world.archive;
  const read = vi.spyOn(RunJournal.prototype, 'read');
  let finish = () => {};
  read.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = () => resolve(null);
      }),
  );
  const first = world.pipeline.resume();
  // The library is opened anew for the next login, and the old one is closed.
  const next = Object.assign(Object.create(Object.getPrototypeOf(mine)), mine, { current: () => true });
  vi.spyOn(mine, 'current').mockReturnValue(false);
  world.app.archive = next;
  void world.pipeline.resume();
  expect(world.pipeline.isResumeSettled()).toBe(false);
  finish();
  await first;
  await settle();
  expect(read).toHaveBeenCalledTimes(2);
  expect(world.pipeline.isResumeSettled()).toBe(true);
});

it('tells when they skip a video, though the import itself stays as it was', async () => {
  const { world } = await imported(false);
  await world.pipeline.resume();
  await settle();
  const pass = world.pipeline.pass();
  const heard = vi.fn(() => world.pipeline.pass());
  world.pipeline.subscribe(heard);
  const next = { ...pass!, skipped: new Set(['one']) };
  world.pipeline.setPass(next);
  expect(heard.mock.results[0].value).toBe(next);
});
